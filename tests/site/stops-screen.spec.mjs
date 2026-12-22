// The first screen of Stops (Service Atlas P6, DUE-130): the stop and its
// share on time, beside one part of a day's departures; the board, the
// departure picker and the address move together.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {test, expect, open, settle, expectClean} from "./fixtures.mjs";

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../site/_site/data");
const read = file => JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8"));
const count = n => n.toLocaleString("en-US");
const STOP = "178409";
const TIMED = ["on_time", "early", "late"];
const rowsOf = stop => {
  const cols = read("views/stops/index.json").columns;
  return read(`views/stops/${stop}.json`).rows.map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
};
const tally = rows => {
  const timed = rows.filter(r => TIMED.includes(r.result)), on = timed.filter(r => r.result === "on_time");
  return {share: `${(100 * on.length / timed.length).toFixed(1)}%`, timed: `${count(on.length)} of ${count(timed.length)} timed departures`,
    untimed: `${count(rows.length - timed.length)} of ${count(rows.length)} scheduled were untimed`};
};

test.describe("the first screen of Stops", () => {
  test("the figure counts the departures shown, for all routes and for one", async ({page, problems}) => {
    await open(page, "stops", {hash: `#${STOP}`});
    const rows = rowsOf(STOP), figure = page.locator(".stop-figure");
    const says = async t => {
      await expect(figure.locator(".rt-big")).toHaveText(t.share);
      await expect(figure).toContainText(t.timed);
      await expect(figure).toContainText(t.untimed);
    };
    await says(tally(rows));
    const chip = page.locator(".route-chips button", {hasText: "Route 60"}), id = await chip.getAttribute("data-value");
    await chip.click();
    await says(tally(rows.filter(r => r.route_id === id)));
    await expect(figure).toContainText("Route 60");
    // One route: the board needs no column for it.
    await expect(page.locator(".board-table thead th", {hasText: "Route"})).toHaveCount(0);
    await expect(page.locator(".board-day")).toContainText("Route 60");
    await expectClean(page, problems);
  });

  test("the board turns to every departure once, and marks the one picked", async ({page, problems}) => {
    await open(page, "stops", {hash: `#${STOP}`});
    const pick = page.locator("#trip-pick"), body = page.locator(".board-table tbody");
    const chosen = () => body.locator("tr.on").getAttribute("data-dep");
    expect(await chosen()).toBe(await pick.inputValue());
    // Back through the days from the newest: every scheduled departure is on one board.
    const back = page.getByRole("button", {name: "Earlier departures"}), on = page.getByRole("button", {name: "Later departures"});
    await expect(on).toHaveAttribute("aria-disabled", "true");
    let n = await body.locator("tr").count();
    for (let i = 0; i < 200 && await back.getAttribute("aria-disabled") === "false"; i++) {
      await back.focus();
      await page.keyboard.press("Enter");
      n += await body.locator("tr").count();
    }
    expect(n).toBe(rowsOf(STOP).length);
    await expect(back).toBeFocused();
    // Turning the board picks nothing.
    const before = await pick.inputValue();
    // On the newest day (the kept data has trip tables for that day only).
    for (let i = 0; i < 200 && (await body.locator("tr").first().getAttribute("data-dep")).slice(0, 10) !== before.slice(0, 10); i++) await on.click();
    const button = body.locator("button.board-pick").first(), key = await body.locator("tr", {has: page.locator("button.board-pick")}).first().getAttribute("data-dep");
    expect(key).not.toBe(before);
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(pick).toHaveValue(key);
    await settle(page);
    expect(await chosen()).toBe(key);
    await expect(body.locator("tr.on button")).toBeFocused();
    await expect(body.locator("tr.on button")).toHaveAttribute("aria-pressed", "true");
    // The picker turns the board too.
    await pick.selectOption(before);
    await settle(page);
    expect(await chosen()).toBe(await pick.inputValue());
    await expectClean(page, problems);
  });

  test("an early arrival at a last stop is explained where it is shown", async ({page}) => {
    const early = rowsOf(STOP).filter(r => r.result === "on_time" && r.minutes_late < -1);
    expect(early.length, "the kept data has such a row").toBeGreaterThan(0);
    await open(page, "stops", {hash: `#${STOP}`});
    const back = page.getByRole("button", {name: "Earlier departures"});
    let seen = 0;
    for (;;) {
      const has = await page.locator(".board-table tr.result-on_time .board-diff").evaluateAll(tds => tds.some(td => td.textContent.startsWith("−") && parseFloat(td.textContent.slice(1)) > 1.05));
      if (has) { seen++; await expect(page.locator(".board-note")).toContainText("an early arrival counts as on time"); }
      if (await back.getAttribute("aria-disabled") === "true") break;
      await back.click();
    }
    expect(seen).toBeGreaterThan(0);
  });

  test("a stop picked in the directory shows its figures at the top", async ({page, problems}) => {
    await open(page, "stops", {hash: `#${STOP}`});
    const other = page.locator(`.dir-link:not([href="#${STOP}"])`).first(), name = await other.textContent();
    await other.click();
    await expect(page.locator(".stop-name")).toHaveText(name);
    await expect(page.locator("#stop-pick")).toBeFocused();
    await expect(page.locator(".stop-name")).toBeInViewport();
    await expectClean(page, problems);
  });

  test("nothing spills or is cut from 320 pixels to a wide desk", async ({page}) => {
    await open(page, "stops", {hash: `#${STOP}`});
    for (const width of [320, 390, 576, 768, 992, 1100, 1440, 1920]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(100);
      const m = await page.evaluate(() => {
        const big = document.querySelector(".rt-big"), scroll = document.querySelector(".board-scroll");
        return {spill: document.documentElement.scrollWidth - document.documentElement.clientWidth, board: scroll.scrollWidth - scroll.clientWidth,
          lines: big.getBoundingClientRect().height / parseFloat(getComputedStyle(big).lineHeight)};
      });
      expect(m.spill, `sideways scroll at ${width}px`).toBeLessThanOrEqual(1);
      expect(m.board, `the board's sideways scroll at ${width}px`).toBeLessThanOrEqual(1);
      expect(m.lines, `the figure's lines at ${width}px`).toBeLessThan(1.5);
    }
  });
});
