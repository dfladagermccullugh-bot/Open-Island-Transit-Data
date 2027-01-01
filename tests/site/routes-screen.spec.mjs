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
      await expect(row.locator(".score-timed")).toHaveText(stats?.scheduled ? `${count(stats.observed)} of ${count(stats.scheduled)} timed` : "No departures scheduled");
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
    await expect(page.locator(".rt-counts")).toContainText(`${count(stats.on_time)} of ${count(stats.observed)} timed departures`);
    await expect(page.locator(".rt-counts")).toContainText(`${count(stats.scheduled)} scheduled · ${count(stats.scheduled - stats.observed)} untimed`);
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
      await expect(page.locator(".rt-timed").first()).toHaveText(`${count(d.stops[0].observed)} of ${count(d.stops[0].scheduled)} timed`);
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
    const days = page.locator("#day-select");
    await days.focus();
    await days.selectOption("saturday");
    // The menu keeps the keyboard, and the direction that ran is shown.
    await expect(days).toBeFocused();
    await expect(days).toHaveValue("saturday");
    await expect(page.locator(".rt-big")).toHaveText("80.0%");
    await expect(page.locator(".rt-counts")).toContainText("24 of 30 timed departures");
    await expect(page.locator("#direction-select")).toHaveValue("1");
    await expect(page.locator(".rt-stops li")).toHaveCount(2);
    await expect(page.locator(".rt-timed").first()).toHaveText("15 of 20 timed");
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
    await days.selectOption("all");
    await expect(page).not.toHaveURL(/days=/);
    await page.goBack();
    await expect(days).toHaveValue("saturday");
    await expect(page.locator(".rt-none")).toContainText("Saturdays");
    await days.selectOption("weekday");
    await expect(page.locator(".rt-stops li")).toHaveCount(view.directions[0].stops.length);
    await expectClean(page, problems);
  });

  // The audit of December 31, check 1: the box draws the option's words over the native select.
  test("the drawn direction says when no bus runs that way on the days picked, and drops it again", async ({page, problems}) => {
    await page.setViewportSize({width: 390, height: 844});
    await withSaturday(page);
    await open(page, "routes", {hash: "#60"});
    await page.addStyleTag({content: "html { font-size: 200%; }"});
    const select = page.locator("#direction-select"), drawn = page.locator(".whole-value", {has: select}).locator(".picked-words");
    const option = () => select.evaluate(n => n.selectedOptions[0].text);
    await select.selectOption("1");
    await select.selectOption("0");
    await page.locator("#day-select").selectOption("saturday");
    await expect.poll(option).toMatch(/ \(none on Saturdays\)$/);
    await expect(drawn).toHaveText(await option());
    await page.locator("#day-select").selectOption("all");
    await expect.poll(option).not.toMatch(/none on/);
    await expect(drawn).toHaveText(await option());
    await expectClean(page, problems);
  });

  // The page is short until its data comes, so the browser's own way back landed up to 700 pixels off.
  for (const [hash, y] of [["#60", 700], ["#60", 1500], ["#1", 300], ["", 500]]) {
    test(`a reload of ${hash || "all routes"} at ${y} pixels, and Back from another page, stay there`, async ({page, problems}) => {
      await open(page, "routes", {hash});
      const at = () => page.evaluate(() => Math.round(scrollY));
      await page.evaluate(top => scrollTo({top, behavior: "instant"}), y);
      await page.waitForTimeout(400);
      for (let i = 0; i < 2; i++) {
        await page.reload();
        await settle(page);
        await expect.poll(at).toBe(y);
      }
      await page.goto("glossary.html");
      await page.goBack();
      await settle(page);
      await expect.poll(at).toBe(y);
      // The reader's own move is never undone, also while the page still settles.
      await page.mouse.move(200, 300);
      await page.mouse.wheel(0, 240);
      await expect.poll(at).toBeGreaterThan(y + 100);
      await page.setViewportSize({width: page.viewportSize().width, height: page.viewportSize().height - 60});
      await page.waitForTimeout(300);
      expect(await at()).toBeGreaterThan(y + 100);
      await expectClean(page, problems);
    });
  }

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

  // The first day of a new schedule: one Sunday is the whole window, as on
  // December 27, 2026. Each stop has `timed` of its 10 departures timed.
  const oneSunday = async (page, {timed = 9, byDay = true} = {}) => {
    await page.route("**/data/ontime/recent.json", async route => {
      const res = await route.fetch(), recent = await res.json();
      Object.assign(recent, {first_service_date: "2026-12-27", last_service_date: "2026-12-27", days: 1, days_without_service: [], schedule_change: {effective: "2026-12-27"}});
      return route.fulfill({response: res, json: recent});
    });
    await page.route("**/data/views/routes/*.json", async route => {
      const res = await route.fetch(), view = await res.json(), {weekday} = view.by_day_type;
      view.by_day_type = {sunday: {...weekday, scheduled: 250, observed: 219, on_time: 181, early: 0, late: 38}};
      for (const d of view.directions) for (const s of d.stops) {
        const c = {scheduled: 10, observed: timed, on_time: timed - 1};
        Object.assign(s, c, {by_day_type: {sunday: c}});
        if (!byDay) delete s.by_day_type;
      }
      return route.fulfill({response: res, json: view});
    });
  };

  for (const byDay of [true, false]) test(`on a window of one Sunday, Sundays lists the same stops as all days (${byDay ? "counts by day" : "no counts by day"})`, async ({page, problems}) => {
    await oneSunday(page, {byDay});
    await open(page, "routes", {hash: "#60"});
    await expect(page.locator("#route-crumb")).toContainText(/New schedule \/ Dec 27, 2026 only/i);
    const stops = page.locator(".rt-stops li"), all = await stops.allInnerTexts();
    expect(all.length).toBeGreaterThan(0);
    await page.locator("#day-select").selectOption("sunday");
    await expect(page.locator(".rt-big")).toHaveText("82.6%");
    await expect(page.locator(".rt-counts")).toContainText("181 of 219 timed departures");
    await expect(page.locator(".rt-counts")).toContainText("250 scheduled · 31 untimed");
    expect(await stops.allInnerTexts()).toEqual(all);
    // A stop with 9 timed departures has its count and no share.
    await expect(page.locator(".rt-timed").first()).toHaveText("9 of 10 timed");
    await expect(page.locator(".rt-share").first()).toContainText("too few");
    await expect(page.locator(".rt-stops li").first().locator(".rt-meter .on")).toHaveCount(9);
    await expect(page.locator(".rt-stops")).not.toContainText("%");
    await expect(page.locator(".rt-few-note")).toBeVisible();
    await expectClean(page, problems);
  });

  // Figma 4:4 and the long route of 106:5887: the menus and the gaps had left
  // one of 411W's stops in view at a desk, and the links onward far below.
  test("at a desk a long route shows its stops and its two links onward on the first screen", async ({page, problems}, info) => {
    test.skip(!info.project.name.startsWith("desktop"), "a desk's layout");
    await page.setViewportSize({width: 1440, height: 960});
    await open(page, "routes", {hash: "#411w"});
    await expect(page.locator(".rt-stops li").first()).toBeVisible();
    await page.waitForTimeout(300);
    const at = async s => page.locator(s).evaluate(e => { const r = e.getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom}; });
    const route = await at("#route-select"), day = await at("#day-select"), links = await at(".route-screen .ov-actions"), column = await at(".rt-stops"), map = await at(".ov-frame");
    expect(Math.abs(day.top - route.top), "the day menu is beside the route menu").toBeLessThan(2);
    expect(day.left).toBeGreaterThan(route.right);
    expect(links.bottom, "the links onward are on the first screen").toBeLessThanOrEqual(960);
    expect(links.top, "they cover no part of the map").toBeGreaterThanOrEqual(map.bottom);
    expect(links.left, "nor of the stops").toBeGreaterThanOrEqual(column.right);
    expect(await page.locator(".rt-stops li").evaluateAll(all => all.filter(e => e.getBoundingClientRect().bottom <= 960).length)).toBeGreaterThanOrEqual(4);
    // The line over the menus is whole: no box around it cuts its end.
    expect(await page.locator("#route-crumb > :last-child").evaluate(e => {
      const words = document.createRange();
      words.selectNodeContents(e);
      const end = words.getBoundingClientRect().right;
      for (let box = e.parentElement; box; box = box.parentElement) if (getComputedStyle(box).overflowX !== "visible" && box.getBoundingClientRect().right < end) return box.className;
      return "whole";
    })).toBe("whole");
    // The keyboard goes route, days, direction, first stop.
    await page.locator("#route-select").focus();
    for (const next of ["#day-select", "#direction-select", ".rt-stops a >> nth=0"]) {
      await page.keyboard.press("Tab");
      await expect(page.locator(next)).toBeFocused();
    }
    // A narrower window puts the menu under the name and the links after the
    // stops; the keyboard stays where it was.
    await page.locator("#day-select").focus();
    await page.setViewportSize({width: 768, height: 960});
    await expect(page.locator(".rt-head #day-select")).toBeFocused();
    await expect(page.locator(".rt-head .ov-actions")).toHaveCount(1);
    await page.setViewportSize({width: 1440, height: 960});
    await expect(page.locator("#day-place #day-select")).toBeFocused();
    await expect(page.locator(".route-screen .ov-actions")).toHaveCount(1);
    // Another route brings its own links, and the list of all routes has neither.
    await page.locator("#route-select").selectOption({label: "Route 1 · Clinton / Oak Harbor"});
    await expect(page.locator(".route-screen .ov-actions")).toHaveCount(1);
    await expect(page.locator(".route-screen .ov-actions")).toContainText("Follow the 8:35 bus");
    await page.locator(".route-screen .ov-actions").getByRole("link", {name: /^All \d+ routes/}).click();
    await expect(page.locator(".rx-index")).toBeVisible();
    await expect(page.locator(".route-screen").locator("#day-select, .overview-map .ov-actions")).toHaveCount(0);
    await page.goBack();
    await expect(page.locator("#day-place #day-select")).toBeVisible();
    await expect(page.locator(".route-screen .ov-actions")).toContainText("Follow the 8:35 bus");
    await expectClean(page, problems);
  });

  test("text at twice its size on a small phone breaks no stop's name, and the words stand beside the number at the usual size", async ({page, problems}, info) => {
    test.skip(!info.project.name.startsWith("phone"), "a phone's layout");
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "routes", {hash: "#411w"});
    const side = await page.evaluate(() => [".rt-big", ".rt-words"].map(s => document.querySelector(s).getBoundingClientRect()).map(r => [r.left, r.right, r.top, r.bottom]));
    expect(side[1][0], "the words are beside the number").toBeGreaterThanOrEqual(side[0][1]);
    await page.setViewportSize({width: 320, height: 844});
    await page.addStyleTag({content: "html { font-size: 200% !important; }"});
    await page.waitForTimeout(300);
    const broken = await page.locator(".rt-stops a").evaluateAll(links => links.flatMap(a => {
      const text = a.firstChild, out = [];
      for (const m of text.data.matchAll(/[A-Za-z]+/g)) {
        const range = document.createRange();
        range.setStart(text, m.index);
        range.setEnd(text, m.index + m[0].length);
        if (new Set([...range.getClientRects()].map(r => Math.round(r.top))).size > 1) out.push(m[0]);
      }
      return out;
    }));
    expect(broken, "words cut in two").toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await expectClean(page, problems);
  });

  // The card beside the street map names both of its populations, and gives no
  // share or median below 10 timed departures, as the figure at the top does.
  for (const [timed, onTime] of [[0, 0], [1, 1], [9, 8], [10, 9]]) test(`the route's card with ${timed} timed departures`, async ({page, problems}) => {
    await page.route("**/data/views/routes/*.json", async route => {
      const res = await route.fetch(), view = await res.json();
      Object.assign(view, {scheduled: 12, observed: timed, on_time: onTime, early: 0, late: timed - onTime});
      return route.fulfill({response: res, json: view});
    });
    await open(page, "routes", {hash: "#60"});
    const cards = page.locator(".route-cards .mini-card"), rated = timed >= 10;
    await expect(cards.nth(0).locator(".mini-big")).toHaveText(rated ? "90%" : "–");
    await expect(cards.nth(0).locator(".note")).toContainText(`${onTime} on time out of ${timed} timed, all directions together.`);
    await expect(cards.nth(0).locator(".split")).toHaveCount(rated ? 1 : 0);
    await expect(cards.nth(0)).not.toContainText("departures timed");
    if (rated) await expect(cards.nth(1).locator(".mini-big")).not.toContainText("–");
    else {
      await expect(cards.nth(0)).toContainText("A share needs at least 10 timed departures.");
      await expect(cards.nth(1).locator(".mini-big")).toContainText("–");
    }
    await expect(cards.nth(2)).toContainText(`${12 - timed} of 12 scheduled departures were untimed.`);
    await expectClean(page, problems);
  });

  test("a choice of days that the period does not have says so, and Show all days returns to the same direction", async ({page, problems}) => {
    await oneSunday(page);
    await open(page, "routes", {hash: "#60"});
    await page.locator("#direction-select").selectOption("1");
    const url = page.url(), names = await page.locator(".rt-stops a").allInnerTexts();
    await page.locator("#day-select").selectOption("weekday");
    await expect(page.locator(".rt-empty")).toHaveText(/No weekdays in this period\s*Dec 27 was a Sunday\./);
    for (const part of [".rt-big", ".rt-below", ".rt-among"]) await expect(page.locator(part)).toBeHidden();
    // The line stays on the map.
    await expect(page.locator(".ov-link-one")).toHaveCount(1);
    await page.locator(".rt-back").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#day-select")).toBeFocused();
    await expect(page.locator("#day-select")).toHaveValue("all");
    await expect(page.locator("#direction-select")).toHaveValue("1");
    expect(await page.locator(".rt-stops a").allInnerTexts()).toEqual(names);
    expect(page.url()).toBe(url);
    await expectClean(page, problems);
  });

  test("stops whose counts are not kept by day show neither every day's figures nor a claim of no service", async ({page}) => {
    await page.route("**/data/views/routes/*.json", async route => {
      const res = await route.fetch(), view = await res.json();
      view.by_day_type.sunday = {...view.by_day_type.weekday};
      for (const d of view.directions) for (const s of d.stops) delete s.by_day_type;
      return route.fulfill({response: res, json: view});
    });
    await open(page, "routes", {hash: "#60"});
    await page.locator("#day-select").selectOption("weekday");
    await expect(page.locator(".rt-none")).toContainText("No weekday breakdown");
    await expect(page.locator(".rt-none")).toContainText("can't separate them by day of the week");
    await expect(page.locator(".rt-stops li")).toHaveCount(0);
    await expect(page.locator(".route-screen")).not.toContainText("No departures were scheduled in this direction");
    await page.locator(".rt-none .rt-back").click();
    expect(await page.locator(".rt-stops li").count()).toBeGreaterThan(0);
  });

  test("the filter keeps the lowest share first, and an empty group clears the map and offers all routes", async ({page, problems}) => {
    await page.route("**/data/ontime/recent.json", async route => {
      const res = await route.fetch(), recent = await res.json();
      Object.values(recent.routes).forEach((r, i) => { if (r.observed >= 10) { r.on_time = Math.ceil(r.observed * (0.7 + i / 100)); r.on_time_share_of_observed = r.on_time / r.observed; } });
      return route.fulfill({response: res, json: recent});
    });
    await open(page, "routes");
    const total = await page.locator(".score-row").count(), more = page.locator(".rx-more");
    const shares = (await page.locator(".score-value").allTextContents()).filter(t => t.includes("%")).map(parseFloat);
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
    if (await more.isVisible()) {
      await expect(page.locator(".score-row:visible")).toHaveCount(6);
      await more.click();
      await expect(page.locator(".score-row").nth(6).locator("a")).toBeFocused();
    }
    await expect(page.locator(".score-row:visible")).toHaveCount(total);
    const filter = page.locator("#route-filter");
    await filter.selectOption("Camano");
    const some = await page.locator(".score-row:visible").count();
    expect(some).toBeGreaterThan(0);
    expect(some).toBeLessThan(total);
    await expect(page.locator(".score-count")).toHaveText(new RegExp(`^${some} routes? of ${total}$`));
    await filter.selectOption("under60");
    await expect(page.locator(".score-row:visible")).toHaveCount(0);
    await expect(page.locator(".rx-none")).toContainText("No rated route is under 60%");
    await expect(page.locator(".ov-frame")).toHaveClass(/ov-quiet/);
    await page.locator(".rx-none button").click();
    await expect(filter).toBeFocused();
    await expect(page.locator(".score-row:visible")).toHaveCount(total);
    await expect(page.locator(".ov-frame")).not.toHaveClass(/ov-quiet/);
    await expectClean(page, problems);
  });

  test("Back from a route finds the list as it was left: its filter and the route that was opened", async ({page, problems}) => {
    await open(page, "routes");
    const filter = page.locator("#route-filter"), rows = page.locator(".score-row:visible");
    await filter.selectOption("ferry");
    await expect(rows).toHaveCount(4);
    // The ferry mark stands on the number's own line, before the name.
    for (const row of await rows.all()) expect(await row.evaluate(li => {
      const [n, m, name] = [".rx-number", ".ferry-tag", ".rx-name"].map(s => li.querySelector(s).getBoundingClientRect());
      return m.left > n.left && m.right <= n.right + 1 && (m.right <= name.left || n.bottom <= name.top + 1);
    })).toBe(true);
    const link = rows.nth(2).locator("a"), to = await link.getAttribute("href");
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(filter).toHaveCount(0);
    await page.goBack();
    await expect(filter).toHaveValue("ferry");
    await expect(rows).toHaveCount(4);
    await expect(page.locator(`.score-row a[href="${to}"]`)).toBeFocused();
    await page.reload();
    await expect(filter).toHaveValue("ferry");
    // A route low in the whole list, which a phone folds, is shown again too.
    await filter.selectOption("all");
    const more = page.locator(".rx-more");
    if (await more.isVisible()) await more.click();
    const last = page.locator(".score-row").nth(8).locator("a"), low = await last.getAttribute("href");
    await last.focus();
    await page.keyboard.press("Enter");
    await expect(filter).toHaveCount(0);
    await page.goBack();
    await expect(page.locator(`.score-row a[href="${low}"]`)).toBeFocused();
    await expectClean(page, problems);
  });

  test("the map stands between the figure and the stops below a desk, for the keyboard too", async ({page}) => {
    await open(page, "routes", {hash: "#60"});
    for (const [width, inside] of [[1440, false], [768, true], [390, true], [1440, false]]) {
      await page.setViewportSize({width, height: 900});
      await expect(page.locator(".rt-map-slot .ov-map")).toHaveCount(inside ? 1 : 0);
      const m = await page.evaluate(() => {
        const [map, stops] = [document.querySelector(".ov-map"), document.querySelector(".rt-stops")];
        return {first: !!(map.compareDocumentPosition(stops) & Node.DOCUMENT_POSITION_FOLLOWING), above: map.getBoundingClientRect().bottom <= stops.getBoundingClientRect().top};
      });
      expect(m, `at ${width}px`).toEqual({first: inside, above: inside});
    }
    // Another route brings its own map, and all routes put it back in its place.
    await page.setViewportSize({width: 390, height: 900});
    await page.locator("#route-select").selectOption({index: 1});
    await expect(page.locator(".rt-map-slot .ov-map")).toHaveCount(1);
    await page.locator("#route-select").selectOption("");
    await expect(page.locator(".route-screen > .overview-map .ov-map")).toHaveCount(1);
  });

  test("text at twice its size keeps every word inside the page", async ({page}) => {
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("font-size", "200%", "important")));
    for (const hash of ["", "#60"]) {
      await open(page, "routes", {hash});
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({width, height: 900});
        await page.waitForTimeout(100);
        const m = await page.evaluate(() => {
          const wide = document.documentElement.clientWidth, seen = e => e.getClientRects().length && !e.closest("svg, .visually-hidden, .ov-map");
          return {spill: document.documentElement.scrollWidth - wide,
            past: [...document.querySelectorAll(".route-screen *")].filter(e => seen(e) && e.getBoundingClientRect().right > wide + 1).map(e => e.className),
            narrow: [...document.querySelectorAll(".rx-name, .rt-stops a, .rt-timed, .score-timed")].filter(e => seen(e) && e.getBoundingClientRect().width < 60 && e.textContent.length > 6).map(e => e.textContent)};
        });
        expect(m, `${hash || "all routes"} at ${width}px`).toEqual({spill: expect.any(Number), past: [], narrow: []});
        expect(m.spill).toBeLessThanOrEqual(1);
      }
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
