// The Overview's first screen (Service Atlas P4, DUE-128): the map's crop and
// links, the figure column at every width, and the way into the routes.
import fs from "node:fs";
import {test, expect, open, settle, expectClean} from "./fixtures.mjs";

const box = (page, selector) => page.locator(selector).locator("visible=true").first().evaluate(n => {
  const r = n.getBoundingClientRect();
  return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height};
});

test.describe("the Overview's first screen", () => {
  test("the Overview's map stays whole at every width, with the plates of its frame", async ({page}) => {
    await page.setViewportSize({width: 1000, height: 900});
    await open(page, "index");
    const plates = () => page.locator(".ov-svg .ov-plate").evaluateAll(all => all.filter(n => n.getBoundingClientRect().width).map(n => n.textContent).sort());
    for (const width of [1000, 768, 390, 320, 1000]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(100);
      await expect(page.locator(".ov-svg")).toHaveAttribute("viewBox", "0 0 840 760");
      const map = await box(page, ".ov-frame");
      expect(Math.abs(map.height / map.width - 760 / 840), `the map's shape at ${width}px`).toBeLessThan(.01);
      if (width < 992) {
        expect(await plates()).toEqual(["Clinton", "Coupeville", "Freeland", "Oak Harbor"]);
        expect(Math.abs(map.width - Math.min(width, 480))).toBeLessThanOrEqual(1);
        // Every plate is whole, and none covers another or the map's key.
        const over = await page.evaluate(() => {
          const f = document.querySelector(".ov-map .ov-frame").getBoundingClientRect();
          const all = [...document.querySelectorAll(".ov-svg .ov-plate, .ov-key-list")].map(n => ({name: n.textContent, r: n.getBoundingClientRect()})).filter(x => x.r.width);
          return all.flatMap(({name, r: a}, i) => [...(a.left < f.left - .5 || a.right > f.right + .5 ? [`${name} is cut`] : []),
            ...all.slice(i + 1).filter(({r: b}) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map(b => `${name} covers ${b.name}`)]);
        });
        expect(over, `plates at ${width}px`).toEqual([]);
      } else expect(await plates()).toEqual(["Camano", "Clinton", "Coupeville", "Everett", "Freeland", "Mount Vernon", "Oak Harbor", "Stanwood"]);
    }
  });

  test("below a desk, Replay is the one action over the map and the routes stand under it", async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "index");
    const replay = page.locator(".overview a[href*='replay.html?story=']:visible"), routes = page.locator(".overview a[href$='routes.html']:visible");
    for (const width of [320, 390, 768, 991]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(100);
      await expect(replay).toHaveCount(1);
      await expect(replay).toHaveText(/^Replay the 8:35 from Clinton/, {useInnerText: true});
      await expect(routes).toHaveCount(1);
      const text = await box(page, ".ov-figure .ov-bar"), action = await replay.boundingBox(), map = await box(page, ".ov-frame"), way = await routes.boundingBox();
      expect(Math.abs(action.width - text.width), `Replay's width at ${width}px`).toBeLessThanOrEqual(1);
      expect(action.height).toBeGreaterThanOrEqual(44);
      expect(action.height, `one line at ${width}px`).toBeLessThanOrEqual(56);
      expect(action.y + action.height).toBeLessThanOrEqual(map.top);
      expect(way.y).toBeGreaterThanOrEqual(map.bottom);
      expect(way.height).toBeGreaterThanOrEqual(44);
    }
    // A desk keeps both beside the map (4:3).
    await page.setViewportSize({width: 1440, height: 900});
    await page.waitForTimeout(100);
    await expect(replay).toHaveText(/^Replay a morning/, {useInnerText: true});
    await expect(routes).toHaveCount(1);
    expect(Math.abs((await replay.boundingBox()).y - (await routes.boundingBox()).y)).toBeLessThanOrEqual(1);
  });

  test("Behind the figure is folded below a desk, open at a desk, and opens by keyboard", async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "index");
    const fold = page.locator("details.behind"), inside = page.locator(".slot-detail .detail-lead"), summary = fold.locator("> summary");
    await expect(fold).toHaveCount(1);
    await expect(inside).toBeHidden();
    expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(inside).toBeVisible();
    await expect(summary).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(inside).toBeHidden();
    // It opens when the window grows to a desk's width, and loading there opens it.
    await page.setViewportSize({width: 1280, height: 900});
    await expect(inside).toBeVisible();
    await page.reload();
    await settle(page);
    await expect(inside).toBeVisible();
  });

  test("a map whose script fails says so, and both ways on stay", async ({page}) => {
    await page.route("**/atlas/network.js", route => route.abort("internetdisconnected"));
    await page.setViewportSize({width: 390, height: 844});
    await page.goto("index.html");
    await expect(page.locator(".ov-failed")).toBeVisible();
    await expect(page.locator(".ov-failed .try-again")).toBeVisible();
    await expect(page.locator(".ov-wait")).toBeHidden();
    await expect(page.locator(".overview").getByText("Error")).toHaveCount(0);
    await expect(page.locator(".overview a[href*='replay.html?story=']:visible")).toHaveCount(1);
    await expect(page.locator(".overview a[href$='routes.html']:visible")).toHaveCount(1);
  });

  test("the crop of a map that comes closer follows the window across a phone's width, both ways", async ({page}) => {
    const crop = () => page.locator(".ov-svg").first().getAttribute("viewBox");
    await page.setViewportSize({width: 1000, height: 900});
    await open(page, "routes");
    expect(await crop()).toBe("0 0 840 760");
    await page.setViewportSize({width: 500, height: 900});
    await expect.poll(crop).toBe("12 70 816 653");
    await page.setViewportSize({width: 1000, height: 900});
    await expect.poll(crop).toBe("0 0 840 760");
  });

  test("the name, the figure and the parts share one margin, and nothing spills", async ({page}) => {
    await open(page, "index");
    for (const width of [320, 390, 575, 576, 699, 700, 768, 991, 992, 1100, 1319, 1320, 1440, 1920]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(100);
      const name = await box(page, ".navbar .navbar-title");
      const eyebrow = await box(page, ".ov-eyebrow");
      const find = await box(page, ".overview-find .jump");
      expect(Math.abs(name.left - eyebrow.left), `name and figure at ${width}px`).toBeLessThanOrEqual(1);
      expect(Math.abs(name.left - find.left), `name and Find at ${width}px`).toBeLessThanOrEqual(1);
      expect(eyebrow.left, `margin at ${width}px`).toBeGreaterThanOrEqual(20);
      const spill = await page.evaluate(() => {
        const l = document.querySelector(".ov-legend");
        return {page: document.documentElement.scrollWidth - document.documentElement.clientWidth, legend: l.scrollWidth - l.clientWidth};
      });
      expect(spill.page, `sideways scroll at ${width}px`).toBeLessThanOrEqual(1);
      expect(spill.legend, `legend at ${width}px`).toBeLessThanOrEqual(0);
    }
  });

  test("days that cross into a new year name both years and fit a phone", async ({page}) => {
    await page.route("**/data/ontime/headline.json", async route => { const res = await route.fetch(), head = await res.json(); return route.fulfill({response: res, json: {...head, first_service_date: "2026-12-08", last_service_date: "2027-01-04"}}); });
    await page.setViewportSize({width: 320, height: 844});
    await open(page, "index");
    await expect(page.locator(".slot-days .cell .ov-eyebrow")).toContainText("Dec 8, 2026 – Jan 4, 2027");
    expect((await box(page, ".slot-days .cell .ov-eyebrow > span:last-child")).right).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });

  // Two timetables in the figure's days, and `days` of the newest one (published on December 28, 2026).
  const twoTables = async (page, {own = true} = {}) => {
    await page.route("**/data/ontime/headline.json", async route => { const res = await route.fetch(), head = await res.json(); return route.fulfill({response: res, json: {...head, first_service_date: "2026-11-30", last_service_date: "2026-12-28", timetables: ["2026-09-27", "2026-12-27"]}}); });
    await page.route("**/data/ontime/recent.json", async route => {
      const res = await route.fetch(), recent = await res.json();
      Object.assign(recent, own ? {first_service_date: "2026-12-27", last_service_date: "2026-12-28", days: 2, schedule_change: {effective: "2026-12-27"}} : {});
      Object.assign(recent.overall, {scheduled: 3884, observed: 3487, on_time: 2902});
      return route.fulfill({response: res, json: recent});
    });
  };

  test("two schedules in the figure are said beside it, opened by keyboard, and never set against each other", async ({page, problems}) => {
    await twoTables(page);
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "index");
    const fold = page.locator(".slot-headline .cell .ov-periods"), summary = fold.locator("summary"), big = await page.locator(".slot-headline .cell .big").textContent();
    await expect(summary).toHaveText("Two schedules in this figure");
    expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(fold.locator("strong")).toBeHidden();
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(fold).toContainText("The newest schedule began on December 27, 2026.");
    await expect(fold).toContainText("Dec 27 – Dec 28, 2026");
    await expect(fold.locator("strong")).toHaveText("83.2% on time");
    await expect(fold).toContainText("2,902 of 3,487 timed departures. 397 of 3,884 scheduled were untimed.");
    await expect(fold).toContainText("the two figures do not show a change");
    await expect(fold).not.toContainText(/percentage points|better|worse|improv/i);
    await expect(summary).toBeFocused();
    // The figure is the one it was.
    await expect(page.locator(".slot-headline .cell .big")).toHaveText(big);
    await expectClean(page, problems);
  });

  test("the line about two schedules leads to how the tracking did, and Back finds it open with the keyboard on the link", async ({page, problems}) => {
    await twoTables(page);
    await open(page, "index");
    const fold = page.locator(".slot-headline .cell .ov-periods"), link = fold.getByRole("link", {name: "What changed in tracking?"});
    await fold.locator("summary").focus();
    await page.keyboard.press("Enter");
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/quality\.html#schedule-change$/);
    await expect(page.getByRole("heading", {name: "When the schedule changes"})).toBeInViewport();
    await page.goBack();
    await expect(fold).toHaveAttribute("open", "");
    await expect(link).toBeFocused();
    await expectClean(page, problems);
  });

  test("one timetable has no such line, and other days than the newest schedule's are not given as its own", async ({page}) => {
    await open(page, "index");
    await expect(page.locator(".ov-periods")).toHaveCount(0);
    await twoTables(page, {own: false});
    await open(page, "index");
    await expect(page.locator(".slot-headline .cell .ov-periods")).toHaveCount(1);
    await expect(page.locator(".slot-headline .cell .ov-periods strong")).toHaveCount(0);
  });

  test("the way into the story says what it is, and opens it", async ({page}) => {
    await open(page, "index");
    const story = JSON.parse(fs.readFileSync(new URL("../../site/atlas/stories/2026-12-14-1155179.json", import.meta.url), "utf8"));
    // The sentence is the story's own: its day, its route and its chapter at Coupeville.
    expect(story.service_date).toBe("2026-12-14");
    expect(JSON.stringify(story.chapters.find(c => c.stop_id === "178316").text)).toMatch(/11 seconds.*inside the five-minute limit/);
    await expect(page.locator(".slot-headline .cell .ov-story")).toHaveText("On December 14, 2026, one Route 1 bus left Coupeville with eleven seconds to spare.");
    await page.locator(".slot-headline .cell .ov-green").click();
    await expect(page).toHaveURL(/replay\.html\?story=2026-12-14-1155179/);
    await expect(page.locator(".atlas-sum h1")).toBeVisible();
    await page.goBack();
    await expect(page.locator(".slot-headline .cell .big")).toBeVisible();
  });

  test("text at twice its size: the figure, its parts and the way on are whole", async ({page}) => {
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("font-size", "200%", "important")));
    await twoTables(page);
    await open(page, "index");
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(100);
      const m = await page.evaluate(() => {
        const wide = document.documentElement.clientWidth, seen = e => e.getClientRects().length && !e.closest("svg, .visually-hidden, .ov-frame");
        const parts = [...document.querySelectorAll(".slot-headline .cell .ov-legend li")].map(n => n.getBoundingClientRect());
        const words = document.createRange(); words.selectNodeContents(document.querySelector(".slot-headline .cell .big"));
        return {spill: document.documentElement.scrollWidth - wide, big: words.getBoundingClientRect().right <= wide,
          past: [...document.querySelectorAll(".overview *, .overview-find *")].filter(e => seen(e) && e.getBoundingClientRect().right > wide + 1).map(e => e.className || e.tagName),
          over: parts.slice(1).filter((b, i) => b.left < parts[i].right - 1 && b.top < parts[i].bottom - 1).length};
      });
      expect(m, `at ${width}px`).toEqual({spill: 0, big: true, past: [], over: 0});
    }
  });

  test("at a desk the map runs from the header's rule to the window's edge", async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await open(page, "index");
    const header = await box(page, "#quarto-header"), map = await box(page, ".ov-frame");
    expect(Math.abs(map.top - header.bottom)).toBeLessThanOrEqual(2);
    expect(map).toMatchObject({left: 600, right: 1440, width: 840, height: 760});
  });

  for (const width of [320, 390, 768, 1440]) test(`the route lines wait, fail and come back on their own at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    let free, mode = "wait";
    const go = new Promise(ok => { free = ok; });
    await page.route("**/data/maps/*.json", async route => { if (mode === "wait") await go; return mode === "ok" ? route.continue() : route.abort("internetdisconnected"); });
    await page.goto("index.html");
    const said = page.locator("#ov-said"), figures = () => page.locator(".slot-headline .cell .ov-figure").innerText();
    // Every sentence that a screen reader is given, in order.
    await page.evaluate(() => { window.heard = []; new MutationObserver(() => { const t = document.getElementById("ov-said").textContent; if (t) window.heard.push(t); }).observe(document.getElementById("ov-said"), {childList: true}); });
    await expect(page.locator(".ov-wait .ov-status")).toHaveText("Loading the routes…");
    await expect(said).toHaveText("Loading the routes…");
    await expect(page.locator(".slot-headline .cell .ov-figure")).toBeVisible();
    // Measured from the page's top: moving the focus may scroll.
    const place = () => page.locator(".overview-find").evaluate(n => n.getBoundingClientRect().top + scrollY);
    const before = {figures: await figures(), find: await place(), map: await box(page, ".ov-wait .ov-frame")};
    const same = async when => {
      expect(await figures(), when).toBe(before.figures);
      expect(Math.abs(await place() - before.find), `what stands under the map, ${when}`).toBeLessThanOrEqual(2);
    };
    mode = "fail";
    free();
    const failed = page.locator(".ov-failed"), plate = failed.locator(".ov-status"), again = failed.locator(".try-again");
    await expect(plate).toHaveText("No route lines · Explore routes →");
    await expect(said).toHaveText("The route lines couldn't load.");
    await same("after the failure");
    // The island stays, and the plate is whole over it.
    const map = await box(page, ".ov-failed .ov-frame"), at = await plate.boundingBox();
    for (const k of ["left", "top", "width", "height"]) expect(Math.abs(map[k] - before.map[k]), k).toBeLessThanOrEqual(2);
    expect(await failed.locator("img").evaluate(n => n.complete && n.naturalWidth > 0)).toBe(true);
    expect(at.x).toBeGreaterThanOrEqual(map.left);
    expect(at.x + at.width).toBeLessThanOrEqual(map.right + .5);
    const link = plate.getByRole("link", {name: "Explore routes"});
    await expect(link).toHaveAttribute("href", /routes\.html$/);
    for (const target of [link, again]) expect((await target.boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Another failure keeps the focus on Try again; then the lines come, and the keyboard goes on at them.
    await again.focus();
    await page.keyboard.press("Enter");
    await expect(plate).toHaveText("Loading the routes…");
    await expect(plate).toHaveText("No route lines · Explore routes →");
    await expect(again).toBeFocused();
    mode = "ok";
    await page.keyboard.press("Enter");
    await expect(page.locator(".ov-map .ov-svg")).toBeVisible();
    await expect(failed).toHaveCount(0);
    await expect(page.locator('.ov-link[tabindex="0"]')).toBeFocused();
    await same("after the recovery");
    await expect(said).toHaveText("");
    const wait = "Loading the routes…", lost = "The route lines couldn't load.";
    expect(await page.evaluate(() => window.heard)).toEqual([wait, lost, wait, lost, wait]);
    // The search box takes the routes in as well.
    await page.locator("#jump-input").fill("58");
    await expect(page.locator("#jump").getByText("Route 58").first()).toBeVisible();
  });

  test("a picture that has not come leaves one sentence in its place", async ({page}) => {
    let free;
    const go = new Promise(ok => { free = ok; });
    await page.route(/front-\d+\.webp|data\/maps\//, async route => { await go; return route.continue(); });
    await page.goto("index.html", {waitUntil: "commit"});
    await expect(page.locator(".ov-ground")).toBeVisible();
    await expect(page.locator(".ov-ground")).toHaveText("Loading the island map…");
    await expect(page.locator(".ov-wait .ov-status")).toBeHidden();
    free();
    await expect(page.locator(".ov-map .ov-svg")).toBeVisible();
    await expect(page.locator(".ov-ground")).toBeHidden();
  });

  test("a phone keeps its replay link when the map could not be drawn", async ({page}) => {
    await page.route(/atlas-relief-1\/relief\.json/, route => route.fulfill({status: 404, body: ""}));
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "index");
    await expect(page.locator(".ov-failed")).toBeVisible();
    await expect(page.locator(".overview a[href*='replay.html?story=']:visible")).toHaveCount(1);
  });

  test("the page names the map's picture itself, cut as the drawn map cuts it", async ({page}, testInfo) => {
    const pictures = [], hold = [], phone = testInfo.project.name.startsWith("phone");
    page.on("request", r => { if (/front-\d+\.webp/.test(r.url())) pictures.push(r.url().split("/").pop()); });
    // The data waits, so that the page is seen as it is before the map.
    let go;
    const ready = new Promise(ok => { go = ok; });
    await page.route("**/data/maps/*.json", async route => { hold.push(1); await ready; return route.continue(); });
    await page.goto("index.html");
    const img = page.locator(".ov-wait img");
    const relief = await (await page.request.get(new URL("vendor/atlas-relief-1/relief.json", page.url()).href)).json();
    // A phone asks for the smaller copy, a desk for the full one, and for no other.
    const wanted = phone ? relief.front.small : relief.front.pictures[0];
    await expect.poll(() => img.evaluate(n => n.complete && n.currentSrc.split("/").pop())).toBe(wanted.file);
    // The figure, its date, its count and the ways on are there without the map.
    for (const words of ["service days", "timed departures were on time", "Explore routes", phone ? "Replay the 8:35 from Clinton" : "Replay a morning"]) await expect(page.locator(".overview").getByText(words).locator("visible=true").first()).toBeVisible();
    const before = {img: await box(page, ".ov-wait img"), action: await box(page, ".slot-headline .ov-actions:visible"), find: await box(page, ".overview-find")};
    go();
    await expect(page.locator(".ov-map .ov-svg image")).toBeAttached();
    await expect(page.locator(".ov-wait")).toBeHidden();
    const after = {img: await box(page, ".ov-svg image"), action: await box(page, ".slot-headline .cell .ov-actions"), find: await box(page, ".overview-find")};
    for (const k of ["left", "top", "width", "height"]) expect(Math.abs(before.img[k] - after.img[k]), `the picture's ${k}`).toBeLessThanOrEqual(2);
    expect(Math.abs(before.action.top - after.action.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(before.find.top - after.find.top), "what stands under the map").toBeLessThanOrEqual(2);
    expect(hold.length).toBe(1);
    expect([...new Set(pictures)]).toEqual([wanted.file]);
    expect(await page.locator(".ov-svg image").getAttribute("href")).toBe(`vendor/atlas-relief-1/${wanted.file}`);
  });

  test("a map that comes closer keeps the full picture on a phone", async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "routes", {hash: "#1"});
    await expect(page.locator(".ov-svg image").first()).toHaveAttribute("href", /front-1260\.webp$/);
  });

  test("the plain copy printed in the page is what the page then draws", async ({page}) => {
    await open(page, "index");
    const words = sel => page.locator(sel).evaluate(n => n.textContent.replace(/\s+/g, " ").trim());
    expect(await words(".days-static")).toBe(await words(".slot-days .cell .ov-eyebrow"));
    expect((await words(".headline-static")).replaceAll(" ", "")).toBe((await words(".slot-headline .cell .ov-figure")).replaceAll(" ", ""));
    const links = sel => page.locator(`${sel} a`).evaluateAll(all => all.map(a => a.href));
    expect(await links(".headline-static")).toEqual(await links(".slot-headline .cell .ov-figure"));
    await expect(page.locator(".headline-static")).toBeHidden();
    await expect(page.locator(".days-static")).toBeHidden();
  });

  // The readout had covered the key: at 1240 pixels while a route was pointed at, and at any
  // desk with large text (up to all of it). With large text the key in turn had covered
  // places (Clinton, Freeland, Camano on 411W): there it stands under the map.
  for (const [name, hash] of [["index", ""], ["routes", "#1"], ["routes", "#411w"]])
    test(`the map's readout never covers its key, whatever route is pointed at (${name}${hash})`, async ({page}) => {
      await page.setViewportSize({width: 1240, height: 900});
      await open(page, name, {hash});
      await expect(page.locator(".ov-map .ov-link").first()).toBeAttached();
      for (const [width, text] of [[1240, 100], [1280, 200], [1440, 100], [1440, 150], [1440, 200], [1920, 200]]) {
        await page.setViewportSize({width, height: 900});
        await page.evaluate(size => { document.documentElement.style.setProperty("font-size", size === 100 ? "" : `${size}%`, "important"); }, text);
        await page.waitForTimeout(100);
        const seen = await page.evaluate(large => {
          const map = document.querySelector(".ov-map"), at = s => map.querySelector(s).getBoundingClientRect(), tall = map.offsetHeight, bad = [];
          const look = name => {
            const k = at(".ov-key-list"), r = at(".ov-readout"), f = at(".ov-frame");
            if (!k.width || !r.width) bad.push(`${name}: not shown`);
            const under = k.top >= f.bottom, corner = Math.abs(f.bottom - k.bottom - .025 * f.width) <= 4;
            if (Math.abs(k.left - f.left - .025 * f.width) > 2 || !(corner || large && under)) bad.push(`${name}: the key is not in its place`);
            for (const g of map.querySelectorAll(".ov-plate:not(.ov-cut)")) {
              const p = g.getBoundingClientRect();
              if (p.width && k.left < p.right && p.left < k.right && k.top < p.bottom && p.top < k.bottom) bad.push(`${name}: the key covers ${g.textContent.trim()}`);
            }
            if (k.left < r.right && r.left < k.right && k.top < r.bottom && r.top < k.bottom) bad.push(`${name}: covers the key`);
            if (r.right > f.right + 1 || r.left < f.left - 1 || k.left < f.left || k.right > f.right + 1) bad.push(`${name}: outside the map's width`);
            if (Math.abs(map.offsetHeight - tall) > 1) bad.push(`${name}: moves the page`);
          };
          look("at rest");
          for (const a of map.querySelectorAll(".ov-link")) { a.dispatchEvent(new MouseEvent("mouseenter")); look(a.getAttribute("aria-label")); a.dispatchEvent(new MouseEvent("mouseleave")); }
          return bad;
        }, text > 100);
        expect(seen, `${width} pixels, text at ${text}%`).toEqual([]);
      }
      // Below a desk the map names its one route at the top, and has no readout.
      await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
      await page.setViewportSize({width: 768, height: 900});
      await expect(page.locator(".ov-map .ov-key-list .one")).toBeVisible();
      await expect(page.locator(".ov-map .ov-readout")).toBeHidden();
    });

  // The route figures can cover other days than the headline (27 service days beside its 28
  // on December 21; one after a schedule change), so the days go with each route's figure.
  for (const [name, hash] of [["index", ""], ["routes", "#1"]])
    for (const [days, first, last, words] of [[27, "2026-11-24", "2026-12-20", "27 service days, Nov 24 – Dec 20, 2026"], [1, "2026-12-27", "2026-12-27", "December 27, 2026 only"]])
      test(`a route on the map says which days its figure covers (${name}, ${days})`, async ({page}) => {
        await page.route("**/data/ontime/recent.json", async route => {
          const answer = await route.fetch();
          await route.fulfill({response: answer, json: {...await answer.json(), days, first_service_date: first, last_service_date: last}});
        });
        await page.setViewportSize({width: 1440, height: 960});
        await open(page, name, {hash});
        const start = page.locator('.ov-link[tabindex="0"]'), readout = page.locator(".ov-readout");
        await start.focus();
        for (const press of [null, "ArrowRight", "End"]) {
          if (press) await page.keyboard.press(press);
          const at = page.locator(".ov-link:focus"), said = await at.getAttribute("aria-label");
          await expect(readout.locator("small")).toHaveText(words);
          await expect(readout.locator("span")).toHaveText(said);
          // The name keeps the figure alone; the days are its description, and nothing is announced besides.
          await expect(at).toHaveAccessibleDescription(words);
          expect(said).not.toContain("2026");
        }
        await expect(page.locator(".ov-map [aria-live], .ov-map [role=status]")).toHaveCount(0);
        await page.locator(".ov-link:focus").blur();
        await expect(readout.locator("small"), "no figure, no days").toBeHidden();
      });

  // Below 1240 pixels the map has no readout at rest. While a route has the focus its figure and
  // its own days hang from the map's lower edge (122:7586).
  for (const [name, hash] of [["index", ""], ["routes", ""], ["routes", "#411w"]])
    test(`below a desk's width a route reached by keyboard shows its figure and its days (${name}${hash})`, async ({page}) => {
      await page.setViewportSize({width: 390, height: 844});
      await open(page, name, {hash});
      const readout = page.locator(".ov-map .ov-readout"), stop = page.locator('.ov-link[tabindex="0"]');
      await expect(page.locator(".ov-map .ov-link").first()).toBeAttached();
      for (const [width, height, text] of [[320, 844, 200], [390, 844, 100], [768, 1024, 100], [1024, 768, 100]]) {
        await page.setViewportSize({width, height});
        await page.evaluate(size => document.documentElement.style.setProperty("font-size", `${size}%`, "important"), text);
        await page.waitForTimeout(100);
        await expect(readout, "nothing at rest").toBeHidden();
        const size = () => page.evaluate(() => [document.documentElement.scrollHeight, document.documentElement.scrollWidth, document.querySelector(".ov-map").offsetHeight]);
        const before = await size();
        await stop.focus();
        for (const press of ["ArrowRight", "End", "Home"]) {
          await page.keyboard.press(press);
          await expect(readout).toBeVisible();
          await expect(readout.locator("span")).toHaveText(await page.locator(".ov-link:focus").getAttribute("aria-label"));
          await expect(readout.locator("small")).toHaveText("2 service days, Nov 19 – Nov 20, 2026");
          const at = await page.evaluate(() => {
            const box = s => document.querySelector(`.ov-map ${s}`).getBoundingClientRect(), r = box(".ov-readout"), f = box(".ov-frame"), k = box(".ov-key-list");
            return {inWindow: r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth,
              hangs: Math.abs(r.top - f.bottom) <= 1 || Math.abs(r.bottom - innerHeight) <= 1,
              // At a desk the key is in the map's lower corner: clear of the card while the map's edge is in sight.
              key: !k.width || k.bottom <= r.top || (innerWidth >= 992 && f.bottom + r.height > innerHeight)};
          });
          expect(at, `${press} at ${width} pixels`).toEqual({inWindow: true, hangs: true, key: true});
        }
        expect(await size(), "nothing moves").toEqual(before);
        await page.keyboard.press("Escape");
        await expect(readout, "Escape puts it away").toBeHidden();
        await expect(page.locator(".ov-link:focus"), "and keeps the focus").toHaveCount(1);
        await page.locator(".ov-link:focus").blur();
      }
    });

  for (const [name, hash, width, height] of [["index", "", 390, 844], ["index", "", 768, 1024], ["routes", "#1", 390, 844]])
    test(`no route is behind its own card (${name}${hash}, ${width} pixels)`, async ({page}) => {
      await page.setViewportSize({width, height});
      await open(page, name, {hash});
      await page.locator('.ov-link[tabindex="0"]').focus();
      await page.keyboard.press("Home");
      const behind = [];
      for (let n = await page.locator(".ov-link").count(); n > 0; n--) {
        await expect(page.locator(".ov-map .ov-readout")).toBeVisible();
        await expect.poll(() => page.evaluate(() => {
          const line = document.activeElement.querySelector(".ov-route, .ov-one").getBoundingClientRect(), map = document.querySelector(".ov-map .ov-frame").getBoundingClientRect();
          return Math.min(line.bottom, map.bottom) <= document.querySelector(".ov-map .ov-readout").getBoundingClientRect().top + 1;
        }), {timeout: 1000}).toBe(true).catch(async () => behind.push(await page.locator(".ov-link:focus").getAttribute("aria-label")));
        await page.keyboard.press("ArrowRight");
      }
      expect(behind).toEqual([]);
    });

  test("one tap on a narrow map still opens the route, and Back returns", async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "index");
    await page.locator('.ov-link[href="routes.html#1c"]').waitFor({state: "attached"});
    // A point on the route's own line.
    const at = await page.evaluate(() => {
      const a = document.querySelector('.ov-link[href="routes.html#1c"]');
      a.closest(".ov-frame").scrollIntoView({block: "center"});
      const path = a.querySelector(".ov-hit"), m = path.getScreenCTM();
      for (let i = 1; i < 60; i++) {
        const p = path.getPointAtLength(path.getTotalLength() * i / 60).matrixTransform(m);
        if (document.elementFromPoint(p.x, p.y)?.closest("a") === a) return {x: p.x, y: p.y};
      }
    });
    await page.mouse.click(at.x, at.y);
    await expect(page).toHaveURL(/routes\.html#1c$/);
    await page.goBack();
    await expect(page.locator(".ov-map .ov-link").first()).toBeAttached();
    await expect(page.locator(".slot-headline .cell .big")).toBeVisible();
  });

  test("a route's figure without known days says so", async ({page}) => {
    await page.route("**/data/ontime/recent.json", async route => {
      const answer = await route.fetch();
      await route.fulfill({response: answer, json: {...await answer.json(), first_service_date: null, last_service_date: null}});
    });
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "index");
    await page.locator('.ov-link[tabindex="0"]').focus();
    await expect(page.locator(".ov-readout small")).toHaveText("Days not available");
    await expect(page.locator(".ov-readout")).toBeVisible();
    await expect(page.locator(".ov-link:focus")).toHaveAccessibleDescription("Days not available");
  });

  test("each route on the map is a link named with its figure, one Tab stop with arrow keys", async ({page, problems}) => {
    await open(page, "index");
    const links = page.locator(".ov-link");
    const listed = await page.locator(".route-links .score-link").evaluateAll(all => all.map(a => [a.getAttribute("href"), a.getAttribute("aria-label").split(". Stops")[0]]).sort());
    const drawn = await links.evaluateAll(all => all.map(a => [a.getAttribute("href"), a.getAttribute("aria-label")]).sort());
    expect(drawn.length).toBeGreaterThan(10);
    expect(drawn, "the same routes and figures as the scorecard").toEqual(listed);
    await expect(page.locator('.ov-link[tabindex="0"]')).toHaveCount(1);
    const first = page.locator('.ov-link[tabindex="0"]');
    await expect(first).toHaveAttribute("href", "routes.html#1");
    await first.focus();
    await page.keyboard.press("ArrowRight");
    const next = page.locator(".ov-link:focus");
    await expect(next).toHaveAttribute("href", "routes.html#1c");
    await expect(page.locator('.ov-link[tabindex="0"]')).toHaveCount(1);
    await expect(page.locator(".ov-readout")).toContainText(await next.getAttribute("aria-label"));
    await page.keyboard.press("Home");
    await expect(page.locator(".ov-link:focus")).toHaveAttribute("href", "routes.html#1");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/routes\.html#1$/);
    await page.goBack();
    await settle(page);
    await expect(page.locator(".ov-link").first()).toBeAttached();
    await expectClean(page, problems);
  });

  test("a phone's header has the name at the left, then Replay and the menu", async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "index");
    const name = await box(page, ".navbar .navbar-title"), menu = await box(page, ".navbar .navbar-toggler");
    const action = page.locator(".nav-action");
    await expect(action).toBeVisible();
    await expect(action).toHaveAttribute("href", /\/?replay\.html$/);
    expect(name.left).toBeLessThan(30);
    expect(menu.right).toBeGreaterThan(360);
    await page.locator(".navbar .navbar-toggler").click();
    await expect(page.locator("#navbarCollapse a", {hasText: "Trends"})).toBeVisible();
    await page.setViewportSize({width: 1280, height: 900});
    await expect(action).toBeHidden();
  });
});
