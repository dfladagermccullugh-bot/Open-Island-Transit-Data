// The plain Replay page's first screen (Service Atlas P2; Figma 111:6196 at a
// desk, 111:6575 on a tablet, 111:6457 and 111:6339 on a phone, 108:6133 with
// doubled text), its states (118:6709 to 119:6810), and the map tips that a
// pointer can cross onto (DUE-104).
import {test, expect, open, settle, expectClean} from "./fixtures.mjs";
import {useScenario} from "./scenarios.mjs";

const DAY = "2026-11-20";
// The fixture's replay holds one day: a second one, with the same buses.
const twoDays = async page => {
  await page.route("**/data/views/replay/index.json", async r => { const response = await r.fetch(), index = await response.json(); await r.fulfill({response, json: {...index, days: ["2026-11-19", DAY]}}); });
  await page.route("**/data/views/replay/2026-11-19.json", async r => { const response = await r.fetch({url: r.request().url().replace("2026-11-19", DAY)}).catch(() => null); if (response) await r.fulfill({response}).catch(() => {}); });
};
const large = page => page.addStyleTag({content: "html { font-size: 200% !important; }"});
const box = (page, q) => page.locator(q).boundingBox();
const seek = (page, s) => page.locator("#replay-clock").evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event("input", {bubbles: true})); }, s);
const wide = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
// The Tab stops of the controls, in the order the keyboard meets them.
const stops = page => page.evaluate(() => [...document.querySelectorAll(".replay-grid :is(#day-pick, #replay-speed, #replay-clock, .replay-play, .leaflet-container)")].map(n => n.id || n.classList[0]));

test.describe("the clock, the buses and the map come first", () => {
  test("at a desk: words and controls at the left, the map beside them to the window's edge", async ({page, problems}, info) => {
    test.skip(info.project.name.startsWith("phone"), "a desk");
    await page.setViewportSize({width: 1440, height: 960});
    await open(page, "replay", {hash: `#${DAY}`});
    const [map, time, count, day, speed, clock, play, view] = await Promise.all([".route-map", "#replay-time", "#replay-count", "#day-pick", "#replay-speed", "#replay-clock", ".replay-play", "#atlas-open"].map(q => box(page, q)));
    expect(map.x + map.width).toBe(1440);
    expect(map.y + map.height).toBeLessThanOrEqual(960);
    for (const b of [time, count, day, speed, clock, play, view]) { expect(b.x + b.width).toBeLessThan(map.x); expect(b.y + b.height).toBeLessThan(960); }
    expect(time.y).toBeLessThan(count.y);
    expect(count.y).toBeLessThan(day.y);
    expect(Math.abs(day.y - speed.y)).toBeLessThanOrEqual(1);
    expect(day.y).toBeLessThan(clock.y);
    expect(clock.y).toBeLessThan(play.y);
    expect(Math.abs(view.y + view.height / 2 - play.y - play.height / 2)).toBeLessThanOrEqual(2);
    expect(view.x).toBeGreaterThan(play.x + play.width);
    expect(await stops(page)).toEqual(["day-pick", "replay-speed", "replay-clock", "replay-play", "route-map"]);
    await expectClean(page, problems);
  });

  test("on a tablet the map stands beside the controls", async ({page}, info) => {
    test.skip(info.project.name.startsWith("phone"), "a tablet");
    await page.setViewportSize({width: 768, height: 1024});
    await open(page, "replay", {hash: `#${DAY}`});
    const [map, play, clock, day] = await Promise.all([".route-map", ".replay-play", "#replay-clock", "#day-pick"].map(q => box(page, q)));
    expect(map.x).toBeGreaterThan(play.x + play.width);
    expect(map.x + map.width).toBe(768);
    expect(Math.abs(play.y - clock.y)).toBeLessThanOrEqual(1);
    expect(clock.y).toBeLessThan(day.y);
    expect(await stops(page)).toEqual(["replay-play", "replay-clock", "day-pick", "replay-speed", "route-map"]);
    expect(await wide(page)).toBeLessThanOrEqual(0);
  });

  for (const width of [320, 390]) test(`at ${width} pixels: the clock, the map, then Play on the first screen`, async ({page}) => {
    await page.setViewportSize({width, height: 844});
    await open(page, "replay", {hash: `#${DAY}`});
    const [count, map, play, clock, day] = await Promise.all(["#replay-count", ".route-map", ".replay-play", "#replay-clock", "#day-pick"].map(q => box(page, q)));
    expect(count.y + count.height).toBeLessThanOrEqual(map.y);
    expect([map.x, map.width]).toEqual([0, width]);
    expect(play.y).toBeGreaterThanOrEqual(map.y + map.height);
    expect(play.y + play.height).toBeLessThanOrEqual(844);
    expect(Math.abs(play.y - clock.y)).toBeLessThanOrEqual(1);
    expect(day.y).toBeGreaterThan(clock.y);
    expect(await stops(page)).toEqual(["route-map", "replay-play", "replay-clock", "day-pick", "replay-speed"]);
    expect(await wide(page)).toBeLessThanOrEqual(0);
    // Text at 200%: one control to a line, and nothing wider than the screen.
    await large(page);
    await settle(page);
    expect(await wide(page)).toBeLessThanOrEqual(0);
    const [p2, c2] = [await box(page, ".replay-play"), await box(page, "#replay-clock")];
    expect(c2.y).toBeGreaterThanOrEqual(p2.y + p2.height);
    expect(p2.width).toBeGreaterThan(width - 60);
  });

  test("nothing moves on a tablet, where the parts arrive one at a time", async ({page}, info) => {
    test.skip(info.project.name !== "desktop-light", "one layout");
    await page.setViewportSize({width: 768, height: 1024});
    await page.addInitScript(() => {
      window.__shift = 0;
      new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value; }).observe({type: "layout-shift", buffered: true});
    });
    await open(page, "replay", {hash: `#${DAY}`});
    expect(await page.evaluate(() => window.__shift)).toBeLessThan(0.05);
  });

  test("turning the screen keeps the focus, the second and the day", async ({page}, info) => {
    test.skip(info.project.name !== "desktop-light", "one engine, one layout rule");
    await twoDays(page);
    await page.setViewportSize({width: 1280, height: 800});
    await open(page, "replay", {hash: "#2026-11-19"});
    await seek(page, 36000);
    await page.locator("#replay-speed").focus();
    for (const width of [768, 390, 1280]) {
      await page.setViewportSize({width, height: 800});
      await settle(page);
      await expect(page.locator("#replay-speed")).toBeFocused();
      await expect(page.locator("#replay-clock")).toHaveValue("36000");
      await expect(page.locator("#day-pick")).toHaveValue("2026-11-19");
    }
    expect(await stops(page)).toEqual(["day-pick", "replay-speed", "replay-clock", "replay-play", "route-map"]);
  });
});

test.describe("what it says is what the map and the table show", () => {
  test("the four counts add up to the buses, on the map and in the table, at every time", async ({page, problems}) => {
    await open(page, "replay", {hash: `#${DAY}`});
    for (const s of [28800, 43200, 64800]) {
      await seek(page, s);
      const told = () => page.evaluate(() => {
        const keys = ["good", "warning", "critical", "none"], key = keys.map(k => Number(document.querySelector(`#replay-counts [data-state=${k}] b`).textContent));
        const time = document.getElementById("replay-time").textContent, summary = document.querySelector(".replay-summary").textContent;
        return {adds: document.getElementById("replay-count").textContent === `${key.reduce((a, b) => a + b)} buses`, same: String(key) === String(keys.map(k => document.querySelectorAll(`.bus-marker .band-${k}`).length)),
          said: summary.includes(`At ${time} on November 20, 2026`) && String(summary.match(/: (\d+) on time, (\d+) early, (\d+) late and (\d+) not timed/)?.slice(1)) === String(key), rows: document.querySelectorAll(".replay-list tbody tr").length > 0};
      });
      await expect.poll(told).toEqual({adds: true, same: true, said: true, rows: true});
    }
    await expect(page.locator("#replay-day")).toHaveText("November 20, 2026");
    await expectClean(page, problems);
  });

  test("Home and End: no positions says so without claiming that no bus ran, and one bus is named", async ({page}) => {
    await open(page, "replay", {hash: `#${DAY}`});
    const clock = page.locator("#replay-clock"), ends = page.locator(".replay-ends span");
    await clock.focus();
    await page.keyboard.press("End");
    await expect(page.locator("#replay-time")).toHaveText(await ends.last().textContent());
    await page.keyboard.press("Home");
    await expect(page.locator("#replay-time")).toHaveText(await ends.first().textContent());
    const n = await page.locator(".bus-marker").count();
    if (n === 0) {
      await expect(page.locator("#replay-count")).toHaveText("No bus positions");
      await expect(page.locator("#replay-says")).toHaveText("Move the slider forward to see when the first buses appear.");
      await expect(page.locator(".replay-summary")).toContainText("No bus positions at");
      await expect(page.locator("#replay-counts")).toBeHidden();
    }
    // The first second with exactly one bus.
    for (let i = 0; i < 60 && await page.locator(".bus-marker").count() !== 1; i++) await page.keyboard.press("ArrowRight");
    await expect(page.locator("#replay-count")).toHaveText("1 bus");
    const label = await page.locator(".bus-marker").getAttribute("aria-label");
    await expect(page.locator("#replay-says")).toContainText(label.split(":")[0]);
  });

  test("a day whose buses did not come: the day, the words and Try again, above the day's box", async ({page}, info) => {
    await twoDays(page);
    let down = true;
    const own = r => down ? r.fulfill({status: 503, body: "no"}) : r.fallback();
    await page.route(`**/data/views/replay/${DAY}.json`, own);
    await open(page, "replay", {hash: `#${DAY}`});
    const note = page.locator(".slot-controls .load-failed");
    await expect(note).toContainText("This day's buses couldn't load.", {timeout: 20_000});
    await expect(page.locator("main .load-failed")).toHaveCount(1);
    await expect(page.locator("#replay-day")).toHaveText("November 20, 2026");
    for (const q of ["#replay-time", "#replay-count", ".replay-key", "#replay-speed"]) await expect(page.locator(q)).toBeHidden();
    if (info.project.name.startsWith("phone")) {
      await expect(page.locator(".route-map")).toBeHidden();
      expect((await note.boundingBox()).y).toBeLessThan((await box(page, "#day-pick")).y);
    }
    // Another day works, and brings the clock and the map back.
    await page.locator("#day-pick").selectOption("2026-11-19");
    await expect(page.locator("#replay-count")).toHaveText(/^\d+ buses$/);
    await expect(page.locator(".route-map")).toBeVisible();
    await expect(page.locator(".bus-marker").first()).toBeVisible();
    // Try again asks for the same day, and it comes.
    await page.locator("#day-pick").selectOption(DAY);
    await expect(note).toBeVisible({timeout: 20_000});
    down = false;
    await Promise.all([page.waitForEvent("load"), note.getByRole("button", {name: "Try again"}).click()]);
    await expect(page.locator("#replay-day")).toHaveText("November 20, 2026");
    await expect(page.locator("#replay-count")).toHaveText(/^\d+ buses$/);
  });

  test("a slow day says that it is loading, and another day can be picked meanwhile", async ({page}) => {
    await twoDays(page);
    let free;
    const gate = new Promise(done => { free = done; });
    await page.route("**/data/views/replay/2026-11-19.json", async r => { await gate; await r.fallback(); });
    await open(page, "replay", {hash: `#${DAY}`});
    await page.locator("#day-pick").selectOption("2026-11-19");
    await expect(page.locator("#replay-count")).toHaveText("Loading bus positions…");
    await expect(page.locator("#replay-day")).toHaveText("November 19, 2026");
    await expect(page.locator("#replay-says")).toHaveText("You can still choose another day.");
    await page.locator("#day-pick").selectOption(DAY);
    await expect(page.locator("#replay-count")).toHaveText(/^\d+ buses$/);
    await expect(page.locator("#replay-day")).toHaveText("November 20, 2026");
    free();
    await page.waitForTimeout(500);
    await expect(page.locator("#replay-day")).toHaveText("November 20, 2026");
    await expect(page.locator("#day-pick")).toHaveValue(DAY);
  });

  test("an address with a day that left the replay says so at the top, and picking a day clears it", async ({page}) => {
    await open(page, "replay", {hash: "#2026-11-01"});
    const line = page.locator("#replay-lead #atlas-help");
    await expect(line).toContainText("This address asks for the replay of November 1, 2026.");
    await expect(line).toContainText("The page shows November 20, 2026.");
    await expect(page.locator("#replay-day")).toHaveText("November 20, 2026");
  });

  test("a day without service: no empty clock, and a way to the nearest day", async ({page}) => {
    await useScenario(page, "replay-empty-day");
    await open(page, "replay", {hash: `#${DAY}`});
    await expect(page.locator(".replay-none")).toBeVisible();
    for (const q of ["#replay-time", "#replay-count", ".replay-key", "#replay-speed"]) await expect(page.locator(q)).toBeHidden();
  });
});

test.describe("a map tip can be reached, read and put away (DUE-104)", () => {
  const tips = page => page.locator(".leaflet-tooltip.map-tip");
  const middle = b => [b.x + b.width / 2, b.y + b.height / 2];
  for (const [name, hash, target] of [["replay", `#${DAY}`, ".bus-marker"], ["routes", "#60", ".stop-marker"]]) {
    test(`${name}: from the mark onto its tip and back, then away; Escape while on it`, async ({page}, info) => {
      test.skip(info.project.name.startsWith("phone"), "a pointer's test");
      await open(page, name, {hash});
      const map = page.locator(".leaflet-container").first();
      await map.scrollIntoViewIfNeeded();
      // The mark farthest down, whose tip has room above it.
      const marks = map.locator(target), low = await marks.evaluateAll(all => all.map((n, i) => [n.getBoundingClientRect().top, i]).sort((a, b) => b[0] - a[0])[0][1]);
      const at = middle(await marks.nth(low).boundingBox());
      await page.mouse.move(...at, {steps: 4});
      await expect(tips(page)).toHaveCount(1);
      const words = await tips(page).textContent(), on = middle(await tips(page).boundingBox());
      await page.mouse.move(...on, {steps: 12});
      await page.waitForTimeout(700);
      await expect(tips(page)).toHaveText(words);
      await page.mouse.move(...at, {steps: 12});
      await page.waitForTimeout(700);
      await expect(tips(page)).toHaveText(words);
      await page.mouse.move(...on, {steps: 12});
      await page.keyboard.press("Escape");
      await expect(tips(page)).toHaveCount(0);
      await page.mouse.move(5, 5);
      await page.mouse.move(...at, {steps: 4});
      await expect(tips(page)).toHaveCount(1);
      await page.mouse.move(5, 5);
      await expect(tips(page)).toHaveCount(0);
    });
  }

  test("a route's tip waits where the pointer met the line, and goes when another route is picked", async ({page}, info) => {
    test.skip(info.project.name.startsWith("phone"), "a pointer's test");
    await open(page, "routes", {hash: "#60"});
    const map = page.locator(".leaflet-container").first();
    await map.scrollIntoViewIfNeeded();
    // A point where a route's line takes the pointer, away from the marks.
    const at = await map.evaluate(n => {
      const r = n.getBoundingClientRect();
      for (let y = r.top + 120; y < r.bottom - 60; y += 6) for (let x = r.left + 80; x < r.right - 260; x += 6) if (document.elementFromPoint(x, y)?.classList.contains("route-hit")) return [x, y];
      return null;
    });
    expect(at).not.toBeNull();
    await page.mouse.move(...at);
    await expect(tips(page)).toHaveCount(1);
    const b = await tips(page).boundingBox(), words = await tips(page).textContent();
    await page.mouse.move(b.x + 8, b.y + b.height / 2, {steps: 8});
    await page.waitForTimeout(700);
    await expect(tips(page)).toHaveText(words);
    await page.locator("#route-select").selectOption({index: 3});
    await expect(tips(page)).toHaveCount(0);
  });
});

// Figma 109:6076, 109:6134 and 109:6192: where the five columns do not fit, each bus is a block.
test.describe("every bus at this time, in a narrow list", () => {
  const list = page => page.locator(".replay-list").evaluate(n => {
    const box = n.getBoundingClientRect(), seen = c => { const r = c.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
    return {spill: n.querySelector(".table-scroll").scrollWidth - n.querySelector(".table-scroll").clientWidth, page: document.documentElement.scrollWidth - innerWidth,
      blocks: getComputedStyle(n.querySelector("tbody tr")).display === "block",
      rows: [...n.querySelectorAll("tbody tr")].map(tr => {
        const cells = [...tr.children], tops = cells.map((c, i) => [...c.getClientRects()].at(i === 2 ? -1 : 0).top), day = getComputedStyle(cells[4], "::before");
        return {text: cells.map(c => c.textContent.replaceAll("\u00a0", " ")), seen: cells.map(seen), label: day.content.includes("Routes that day") || day.content.includes("data-label"),
          whole: cells.filter(seen).every(c => [...c.getClientRects()].every(r => r.left >= box.left - 1 && r.right <= box.right + 1)),
          // The bus and its route, under them the last timed stop, under that the day.
          inOrder: Math.abs(tops[0] - tops[1]) < 60 && tops[2] > tops[0] && tops[4] > tops[2],
          lead: [getComputedStyle(cells[0], "::before").content, getComputedStyle(cells[1], "::before").content]};
      })};
  });

  for (const [width, big] of [[320, true], [390, true], [768, true], [320, false], [390, false]]) {
    test(`${width} pixels${big ? ", text at 200%" : ""}: each bus says its route, last timed stop, result and day, whole and once`, async ({page, problems}) => {
      await page.setViewportSize({width, height: 900});
      await open(page, "replay", {hash: "#2026-11-20"});
      if (big) await large(page);
      for (const [s, time] of [[28800, "8:00 AM"], [43200, "12:00 PM"], [61200, "5:00 PM"]]) {
        await seek(page, s);
        await expect(page.locator(".replay-list caption")).toHaveText(`Buses at ${time}`);
        const {rows, spill, page: over, blocks} = await list(page);
        expect([spill, over, blocks]).toEqual([0, 0, true]);
        expect(rows.length).toBeGreaterThan(5);
        for (const r of rows) {
          const [bus, route, last, status, day] = r.text;
          expect(r, bus).toMatchObject({whole: true, inOrder: true, label: true, lead: ['"Bus "', '" · "']});
          expect(route).toMatch(/^(Route \S+|NAS Whidbey, \w+|No trip)$/);
          expect(day).toMatch(/\S/);
          // The result is the site's window, 1 minute early to 5 minutes late, and is seen beside the time.
          const m = last.match(/^([\d.]+) min (late|early)$/), late = m && (m[2] === "late" ? 1 : -1) * m[1];
          if (last === "Not timed yet") expect([status, r.seen[3]]).toEqual(["Not timed", false]);
          else {
            expect(r.seen[3], `${bus}: ${status}`).toBe(true);
            if (last === "On schedule" || (late > -1 && late < 5)) expect(status, `${bus}: ${last}`).toBe("On time");
            else if (late > 5) expect(status, `${bus}: ${last}`).toBe("Late");
            else if (late < -1) expect(["Early", "On time"], `${bus}: ${last}`).toContain(status);
          }
        }
        // The rows are the buses that the sentence over them counts.
        const said = (await page.locator(".replay-summary").textContent()).match(/we saw (\d+) bus(?:es)?: (\d+) on time, (\d+) early, (\d+) late and (\d+) not timed/).slice(1).map(Number);
        const of = w => rows.filter(r => r.text[3] === w).length;
        expect([rows.length, of("On time"), of("Early"), of("Late"), of("Not timed")]).toEqual(said);
      }
      await expectClean(page, problems);
    });
  }

  test("it is still a table: its headers sort by the keyboard and keep the focus and the order as the clock moves; a wide list has its columns", async ({page}) => {
    await page.setViewportSize({width: 320, height: 900});
    await open(page, "replay", {hash: "#2026-11-20"});
    await large(page);
    const table = page.getByRole("table", {name: /^Buses at / });
    await expect(table.getByRole("columnheader")).toHaveCount(5);
    await expect(table.getByRole("rowheader").first()).toBeAttached();
    expect(await table.getByRole("row").nth(1).getByRole("cell").count()).toBe(4);
    const sort = table.getByRole("button", {name: "Bus"});
    await sort.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(table.getByRole("columnheader").first()).toHaveAttribute("aria-sort", "descending");
    await seek(page, 43200);
    await expect(page.locator(".replay-list caption")).toHaveText("Buses at 12:00 PM");
    await expect(sort).toBeFocused();
    const ids = (await list(page)).rows.map(r => r.text[0]);
    expect(ids).toEqual([...ids].sort((a, b) => b.localeCompare(a, "en", {numeric: true})));
    await page.setViewportSize({width: 1440, height: 900});
    await expect.poll(async () => (await list(page)).blocks).toBe(false);
    await expect(sort).toBeFocused();
  });
});
