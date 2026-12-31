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
    // Under a rule and apart from the destination over it (Figma 109:6250).
    const [note, picker] = await Promise.all([".two-same", "#route-b"].map(s => page.locator(s).evaluate(n => ({top: n.getBoundingClientRect().top, rule: parseFloat(getComputedStyle(n).borderTopWidth), under: n.closest(".two-pickers")?.getBoundingClientRect().bottom}))));
    expect(note.rule).toBeGreaterThan(0);
    expect(note.top - picker.under).toBeGreaterThanOrEqual(12);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await expect(page.locator("#panel-two h2").first()).toBeInViewport();
  });

  test("two routes by the keyboard: whole focus ring, focus kept, and the place kept on a reload", async ({page, problems}) => {
    await open(page, "compare", {query: "?route=60&with=6", hash: "#two-routes"});
    const first = page.locator("#route-a2"), number = page.locator(".two-side.one .eyebrow");
    // Nothing around a picker cuts the ring drawn outside it.
    for (const id of ["route-a2", "route-b"]) expect(await page.locator(`#${id}`).evaluate(n => {
      for (let e = n.parentElement; e.id !== "panel-two"; e = e.parentElement) if (getComputedStyle(e).overflowX !== "visible") return e.className;
      return "";
    }), id).toBe("");
    await first.focus();
    const was = await first.inputValue();
    await page.keyboard.press("ArrowUp");
    await expect(first).not.toHaveValue(was);
    await expect(number).toHaveText(`Route ${RECENT.routes[await first.inputValue()].short_name}`);
    await expect(first).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(first).toBeFocused();
    const now = await first.inputValue();
    await expect(page).toHaveURL(new RegExp(`route=${RECENT.routes[now].short_name}&with=6#two-routes$`, "i"));
    // The first tab's picker, changed later, is followed here.
    await page.getByRole("tab", {name: "Our routes"}).click();
    await page.locator("#route-a").selectOption(named("1")[0]);
    await page.getByRole("tab", {name: "Two routes"}).click();
    await expect(first).toHaveValue(named("1")[0]);
    await expect(number).toHaveText("Route 1");
    // A reload stays where the reader was, not at the tab's top.
    await settle(page);
    await page.locator(".two-say").evaluate(n => scrollTo({top: scrollY + n.getBoundingClientRect().top - 120, behavior: "instant"}));
    const y = await page.evaluate(() => Math.round(scrollY));
    expect(y).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => history.state?.y)).toBe(y);
    const there = async () => {
      await settle(page);
      await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - y)).toBeLessThan(3);
      await expect(first).toHaveValue(named("1")[0]);
    };
    await page.reload();
    await there();
    await page.goto("glossary.html");
    await page.goBack();
    await there();
    await expectClean(page, problems);
  });

  test("the map's code is not loaded before the tab is opened", async ({page}) => {
    const asked = [];
    page.on("request", r => asked.push(r.url()));
    await open(page, "compare");
    expect(asked.filter(u => /atlas\/network\.js|atlas-relief/.test(u))).toEqual([]);
  });

  // The peers' file with changes: fn gets the summary and changes it.
  const peers = (page, fn) => page.route("**/data/compare/summary.json", async route => {
    const res = await route.fetch(), cmp = await res.json();
    fn(cmp.peers.filter(p => p.our_method_on_their_feed?.on_time_share != null), cmp);
    return route.fulfill({response: res, json: cmp});
  });
  const CMP = read("compare/summary.json");
  const SAMPLED = CMP.peers.filter(p => p.our_method_on_their_feed?.on_time_share != null);
  const one = v => `${(100 * v).toFixed(1)}%`;

  test("other agencies: every pair is on a phone's first screen, before the methods", async ({page, problems}) => {
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "compare", {hash: "#agencies"});
    const rows = page.locator(".pair");
    await expect(rows).toHaveCount(SAMPLED.length);
    for (const [i, p] of SAMPLED.entries()) {
      const o = p.our_method_on_their_feed, row = rows.nth(i);
      await expect(row.locator("h3")).toHaveText(p.agency);
      await expect(row.locator(".them.pair-value")).toHaveText(one(o.on_time_share));
      await expect(row.locator(".us.pair-value")).toHaveText(one(p.island_same_hours.recount_under_our_rule));
      await expect(row).toContainText(`95% range ${one(o.on_time_interval_95[0])}–${one(o.on_time_interval_95[1])}`);
      await expect(row).toContainText(`${count(o.moments_measured)} timed departures`);
    }
    const last = await rows.last().boundingBox();
    expect(last.y + last.height).toBeLessThanOrEqual(844);
    const tab = await page.getByRole("tab", {name: "Other agencies"}).boundingBox();
    expect(tab.height).toBeGreaterThanOrEqual(44);
    expect(tab.x + tab.width).toBeLessThanOrEqual(390);
    // At 320 pixels every tab is whole, and nothing of the row is scrolled away (62:2140).
    await page.setViewportSize({width: 320, height: 844});
    await page.reload();
    await settle(page);
    for (const name of ["Our routes", "Two routes", "Other agencies"]) {
      const narrow = await page.getByRole("tab", {name}).boundingBox();
      expect(narrow.x, name).toBeGreaterThanOrEqual(0);
      expect(narrow.x + narrow.width, name).toBeLessThanOrEqual(320);
      expect(narrow.height, name).toBeGreaterThanOrEqual(44);
    }
    expect(await page.locator(".tabbar").evaluate(n => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(0);
    // The focus ring stands clear of the words and of the window's edge (62:2140).
    await page.getByRole("tab", {name: "Two routes"}).focus();
    await page.keyboard.press("ArrowRight");
    const ring = await page.getByRole("tab", {name: "Other agencies"}).evaluate(n => { const c = getComputedStyle(n), out = parseFloat(c.outlineOffset) + parseFloat(c.outlineWidth); return {off: parseFloat(c.outlineOffset), right: n.getBoundingClientRect().right + out}; });
    expect(ring.off).toBeGreaterThan(0);
    expect(ring.right).toBeLessThanOrEqual(320);
    await page.setViewportSize({width: 390, height: 844});
    // One name for the panel, and its links reach the methods under it.
    await expect(page.locator("#panel-agencies").getByRole("heading", {name: "Other agencies"})).toHaveCount(0);
    await page.getByRole("link", {name: "See sample dates and methods"}).click();
    await expect(page.locator("#panel-agencies")).toBeVisible();
    await expect(page.getByRole("heading", {name: "Their buses and ours, timed the same way"})).toBeInViewport();
    await expectClean(page, problems);
  });

  test("other agencies: each row keeps its own recount, one scale holds every end, and dots that meet are told apart", async ({page}) => {
    await peers(page, ps => {
      ps[0].our_method_on_their_feed.on_time_share = 0.7;
      ps[0].our_method_on_their_feed.on_time_interval_95 = [0.42, 0.86];
      ps[0].island_same_hours.recount_under_our_rule = 0.702;
      ps[1].our_method_on_their_feed.on_time_share = 0.93;
      ps[1].our_method_on_their_feed.on_time_interval_95 = [0.9, 0.96];
      ps[1].island_same_hours.recount_under_our_rule = 0.655;
    });
    await open(page, "compare", {hash: "#agencies"});
    await expect(page.locator(".pair .us.pair-value")).toHaveText(["70.2%", "65.5%"]);
    const tracks = await page.locator(".pair-track").evaluateAll(all => all.map(t => {
      const b = t.getBoundingClientRect(), dot = c => { const r = t.querySelector(c).getBoundingClientRect(); return {x: r.left + r.width / 2, top: r.top, bottom: r.bottom}; };
      const bar = t.querySelector(".pair-range").getBoundingClientRect();
      return {ends: [t.querySelector(".pair-tick.first").textContent, t.querySelector(".pair-tick.last").textContent], inside: bar.left >= b.left && bar.right <= b.right,
        them: dot(".them"), us: dot(".us"), left: b.left, width: b.width};
    }));
    for (const t of tracks) {
      expect(t.ends).toEqual(["40%", "100%"]);
      expect(t.inside).toBe(true);
    }
    // 65.5% stands where the scale puts it.
    expect(Math.abs(tracks[1].us.x - (tracks[1].left + tracks[1].width * (0.655 - 0.4) / 0.6))).toBeLessThanOrEqual(1);
    expect(tracks[0].them.bottom, "two dots at one place do not cover each other").toBeLessThanOrEqual(tracks[0].us.top + 1);
  });

  test("other agencies: two dots never touch without being set apart, at any distance on a narrow phone", async ({page}) => {
    let step = 0;
    // A scale from 60% to 90%: these steps are 3.8% to 5.7% of its length.
    await peers(page, all => all.forEach(p => {
      Object.assign(p.our_method_on_their_feed, {on_time_share: .72, on_time_interval_95: [.65, .8]});
      p.island_same_hours.recount_under_our_rule = .72 - step;
    }));
    for (const width of [320, 390]) for (step of [.0115, .0125, .0135, .015, .017]) {
      await page.setViewportSize({width, height: 844});
      await page.goto("compare.html?x=" + width + step + "#agencies");
      const dots = await page.locator(".pair-track").first().evaluate(t => [".them", ".us"].map(c => { const r = t.querySelector(`.pair-dot${c}`).getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2}; }));
      const [a, b] = dots;
      expect(Math.hypot(a.x - b.x, a.y - b.y), `${step} apart at ${width}px`).toBeGreaterThanOrEqual(a.r + b.r);
    }
  });

  test("other agencies: samples that cross into a new year name both years", async ({page}) => {
    await peers(page, all => all.forEach(p => { p.our_method_on_their_feed.service_dates = ["2026-12-29", "2027-01-05"]; }));
    await open(page, "compare", {hash: "#agencies"});
    await expect(page.locator(".pair-foot")).toContainText("Dec 29, 2026 – Jan 5, 2027");
  });

  test("other agencies: a missing recount or range is said, never drawn", async ({page}) => {
    await peers(page, ps => { ps[0].our_method_on_their_feed.on_time_interval_95 = [null, null]; ps[1].island_same_hours = null; });
    await open(page, "compare", {hash: "#agencies"});
    const [a, b] = [page.locator(".pair").nth(0), page.locator(".pair").nth(1)];
    await expect(a).toContainText("95% range not available");
    await expect(a.locator(".pair-range")).toHaveCount(0);
    await expect(b.locator(".us.pair-value")).toHaveText("Not ready yet");
    await expect(b.locator(".pair-dot.us")).toHaveCount(0);
    await expect(page.locator(".pair-key")).toContainText("appears the night after the latest sample");
  });

  test("each tab says what it counts and its own days", async ({page}) => {
    const {dateSpan} = await import("../../site/lib.js");
    await open(page, "compare");
    const line = panel => page.locator(`${panel} .pair-eyebrow`);
    // The routes' figures cover the days of the route file; the agencies' line gives no such days.
    for (const [panel, words] of [["#panel-routes", "Our routes"], ["#panel-two", `${RECENT.days} service days`]]) {
      await expect(line(panel)).toContainText(words);
      await expect(line(panel)).toContainText(RECENT.last_service_date.slice(0, 4));
      await expect(line(panel)).toContainText(dateSpan(RECENT.first_service_date, RECENT.last_service_date));
    }
    await expect(line("#panel-agencies")).toHaveText(/Same weekdays\s*\/\s*Same hours/);
  });

  test("a route with too few timed departures has no share and is never compared", async ({page}) => {
    const [id] = named("60");
    await page.route("**/data/ontime/recent.json", async route => {
      const res = await route.fetch(), recent = await res.json();
      Object.assign(recent.routes[id], {scheduled: 12, observed: 9, on_time: 8, on_time_share_of_observed: 8 / 9, observed_share: 9 / 12});
      return route.fulfill({response: res, json: recent});
    });
    await open(page, "compare", {query: "?route=60&with=1"});
    await expect(page.locator(".picked-share")).not.toContainText("%");
    await expect(page.locator(".picked")).toContainText("8 of 9 timed departures");
    await page.getByRole("link", {name: "Compare it with another"}).click();
    await expect(page.locator(".two-side.one .rt-big")).toHaveText("–");
    await expect(page.locator(".two-say")).toContainText("so they are not compared");
    await expect(page.locator(".two-say")).not.toContainText("percentage points");
  });

  test("text at twice its size: whole tabs in a list, the arrows move in it, and nothing is cut", async ({page}) => {
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("font-size", "200%", "important")));
    for (const hash of ["", "#two-routes", "#agencies"]) {
      await open(page, "compare", {query: "?route=1&with=60", hash});
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({width, height: 900});
        await page.waitForTimeout(150);
        const m = await page.evaluate(() => {
          const wide = document.documentElement.clientWidth, seen = e => e.getClientRects().length && !e.closest("svg, .table-scroll, .visually-hidden");
          return {spill: document.documentElement.scrollWidth - wide, tabs: [...document.querySelectorAll("[role=tab]")].filter(t => { const b = t.getBoundingClientRect(); return b.left < 0 || b.right > wide || t.scrollWidth > t.clientWidth + 1; }).length,
            past: [...document.querySelectorAll("main *")].filter(e => seen(e) && e.getBoundingClientRect().right > wide + 1).map(e => e.className || e.tagName)};
        });
        expect(m.spill, `${hash} at ${width}px`).toBeLessThanOrEqual(1);
        expect({tabs: m.tabs, past: m.past}, `${hash} at ${width}px`).toEqual({tabs: 0, past: []});
      }
    }
    await page.setViewportSize({width: 320, height: 900});
    await page.getByRole("tab", {name: "Other agencies"}).focus();
    await page.keyboard.press("ArrowUp");
    await expect(page.getByRole("tab", {name: "Two routes"})).toBeFocused();
    await expect(page.locator("#panel-two")).toBeVisible();
    await page.keyboard.press("Home");
    await expect(page.getByRole("tab", {name: "Our routes"})).toHaveAttribute("aria-selected", "true");
    // One tab is the page's stop for the Tab key.
    await expect(page.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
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

// Codex, December 23: a dark page's native route lists were near-white on
// white in WebKit, because the page never told the browser its theme.
test("native controls follow the theme, also after a switch", async ({page}, info) => {
  await open(page, "compare", {hash: "#two-routes"});
  const scheme = () => page.locator(".two-pickers select").first().evaluate(n => getComputedStyle(n).colorScheme);
  const dark = info.project.name.endsWith("dark");
  await expect.poll(scheme).toBe(dark ? "dark" : "light");
  await page.locator(".quarto-color-scheme-toggle:visible").first().click();
  await expect.poll(scheme).toBe(dark ? "light" : "dark");
});

test.describe("text and names between the two frame sizes (EXTRA-V15; Figma 4:3, 4:13, 65:3420)", () => {
  // The real size of a drawn letter: the type's size times every scale on it.
  const sizes = (page, where) => page.locator(where).evaluateAll(all => all.filter(n => n.getClientRects().length)
    .map(n => [n.textContent, parseFloat(getComputedStyle(n).fontSize) * n.getScreenCTM().a]));

  test("a place name on the island maps is never under 11.9 pixels, and no name covers another", async ({page}) => {
    test.slow();
    for (const width of [576, 768, 992, 1024, 1160, 1280, 1440]) {
      await page.setViewportSize({width, height: 900});
      for (const [name, hash] of [["index", ""], ["routes", ""], ["routes", "#1"]]) {
        await page.goto("about:blank");
        await open(page, name, {hash});
        await expect(page.locator(".ov-map .ov-svg").first()).toBeVisible({timeout: 30_000});
        await page.waitForTimeout(300);
        const where = `${name}${hash} at ${width}`, seen = await sizes(page, ".ov-map .ov-plate text, .ov-map .ov-badge text");
        expect(seen.length, where).toBeGreaterThan(2);
        for (const [text, size] of seen) expect(size, `${where}: ${text}`).toBeGreaterThanOrEqual(11.9);
        const over = await page.locator(".ov-map .ov-plate:not(.ov-camano) rect").evaluateAll(all => {
          const boxes = all.map(n => n.getBoundingClientRect()).filter(b => b.width);
          return boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)).length;
        });
        expect(over, where).toBe(0);
      }
    }
  });

  test("chart text is the site's own typeface, and an axis title stands clear of the number under it", async ({page}) => {
    for (const [name, hash] of [["compare", ""], ["compare", "#two-routes"], ["predictions", ""], ["stops", ""], ["ontime", ""]]) {
      await page.goto("about:blank");
      await open(page, name, {hash});
      const chart = page.locator('main svg[class*="plot-"]');
      await page.evaluate(() => document.querySelectorAll("main details").forEach(d => { d.open = true; }));
      await expect(chart.first()).toBeAttached({timeout: 30_000});
      await page.waitForTimeout(600);
      const seen = await chart.evaluateAll(all => all.filter(s => s.getClientRects().length).map(s => {
        const texts = [...s.querySelectorAll("text")].filter(t => t.textContent.trim()), title = texts.find(t => t.textContent.startsWith("↑"));
        const box = title?.getBoundingClientRect();
        const near = !box ? [] : texts.filter(t => t !== title).map(t => t.getBoundingClientRect()).filter(b => b.left < box.right && box.left < b.right && b.top < box.bottom && box.top < b.bottom);
        return {type: getComputedStyle(s).fontFamily, near: near.length, title: title?.textContent};
      }));
      for (const s of seen) {
        expect(s.type, name).toMatch(/^"?DM Sans/);
        expect(s.near, `${name}${hash}: ${s.title}`).toBe(0);
      }
    }
  });

  test("Compare names every route it has room for from a tablet up", async ({page}) => {
    for (const width of [768, 1024, 1440]) {
      await page.setViewportSize({width, height: 900});
      await page.goto("about:blank");
      await open(page, "compare");
      const chart = page.locator("svg.follow-dots");
      await expect(chart).toBeVisible({timeout: 30_000});
      for (const route of ["1C", "411W", "NAS AM", "60"]) await expect(chart.locator("text", {hasText: new RegExp(`^${route}$`)}), `${route} at ${width}`).toHaveCount(1);
    }
  });
});
