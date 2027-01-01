// What the pages do when a reader uses them: picking routes, resizing,
// using only the keyboard, tapping on a phone, and reading days that need
// special handling.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {PAGES, expect, expectClean, open, settle, test} from "./fixtures.mjs";
import {useScenario} from "./scenarios.mjs";

// "Behind the figure" is folded below a desk's width.
const openBehind = page => page.locator("details.behind").evaluate(d => { if (!d.open) d.querySelector("summary").click(); });

const here = path.dirname(fileURLToPath(import.meta.url));

const desktopOnly = ({}, info) => test.skip(!info.project.name.startsWith("desktop"), "a desk-sized window");
const phoneOnly = ({}, info) => test.skip(!info.project.name.startsWith("phone"), "a touch screen");

test.describe("picking a route", () => {
  test("the picker, the address, the caption and the detail move together", async ({page, problems}) => {
    await open(page, "routes");
    await expect(page.locator("#map-caption")).toContainText("All routes are shown");
    await page.locator("#route-select").selectOption({label: "Route 60 · Freeland – Langley – Clinton"});
    await expect(page).toHaveURL(/routes\.html#60$/);
    await expect(page.locator("#map-caption")).toContainText("Route 60");
    await expect(page.locator("#route-detail h2")).toContainText("Route 60");
    // The Back button returns to all routes, and Forward to the route.
    await page.goBack();
    await expect(page.locator("#route-select")).toHaveValue("");
    await expect(page.locator("#route-detail details.all-routes > summary")).toContainText("All routes");
    await page.goForward();
    await expect(page.locator("#route-detail h2")).toContainText("Route 60");
    await expectClean(page, problems);
  });

  test("a route's name in the table of all routes opens that route", async ({page}) => {
    await open(page, "routes");
    // The table is folded under the scorecard (Neon's review, December 2).
    await page.locator("#route-detail details.all-routes > summary").click();
    await page.locator("#route-detail table a", {hasText: "Route 1C"}).click();
    await expect(page.locator("#route-select")).not.toHaveValue("");
    await expect(page.locator("#route-detail h2")).toContainText("Route 1C");
  });

  test("an address that names no route shows all routes and is tidied", async ({page}) => {
    await open(page, "routes", {hash: "#no-such-route"});
    await expect(page.locator("#route-detail details.all-routes > summary")).toContainText("All routes");
    await expect(page).toHaveURL(/routes\.html$/);
  });

  test("the stop-by-stop link keeps the picked route (DUE-61)", async ({page, problems}) => {
    await open(page, "routes", {hash: "#60"});
    await expect(page.locator("#route-detail h2")).toContainText("Route 60");
    await page.locator("#map-caption a", {hasText: "Median, spread and time of day"}).click();
    await expect(page.locator("#route-detail")).toBeFocused();
    await expect(page).toHaveURL(/routes\.html#60$/);
    await expect(page.locator("#route-select")).not.toHaveValue("");
    await expect(page.locator("#route-detail h2")).toContainText("Route 60");
    // An address typed by hand that names this part of the page keeps the route too.
    await page.evaluate(() => { location.hash = "#route-detail"; });
    await page.waitForTimeout(200);
    await expect(page.locator("#route-detail h2")).toContainText("Route 60");
    await expectClean(page, problems);
  });

  test("the picked route's stops can be reached and read with the keyboard", async ({page}) => {
    await open(page, "routes", {hash: "#60"});
    const stop = page.locator(".stop-marker").first();
    await expect(stop).toHaveAttribute("aria-label", /on time|too few/);
    await stop.focus();
    await expect(page.locator(".leaflet-tooltip.map-tip")).toBeVisible();
  });
});

test.describe("the navbar and the data and docs tabs", () => {
  const TABS = ["Data quality", "Predictions", "Explore with SQL", "Download data", "Methods", "Limits & corrections", "Codebook", "Glossary"];

  test("the navbar reads in order and ends with Data & docs", async ({page, problems}) => {
    await open(page, "index");
    const top = page.locator("#navbarCollapse > ul.navbar-nav").first().locator(":scope > li > a");
    await expect(top).toHaveText(["Overview", "Routes", "Stops", "Trends", "Compare", "Replay", "Data & docs"]);
    await expect(page.locator(".navbar a", {hasText: "Data & docs"})).toHaveAttribute("href", /docs\.html$/);
    await expectClean(page, problems);
  });

  test("every data and docs page has the same tabs, and marks its own", async ({page}) => {
    for (const [name, tab] of [["quality", "Data quality"], ["predictions", "Predictions"], ["explore", "Explore with SQL"], ["data", "Download data"], ["methods", "Methods"],
                               ["limits", "Limits & corrections"], ["codebook", "Codebook"], ["glossary", "Glossary"]]) {
      await open(page, name);
      const tabs = page.locator("nav.docs-nav a");
      await expect(tabs).toHaveText(TABS);
      await expect(page.locator("nav.docs-nav a.active")).toHaveText(tab);
      await expect(page.locator("nav.docs-nav a[aria-current]")).toHaveText(tab);
      // Data & Docs in the navbar stands for all eight pages, and is marked
      // as the current section on each (DUE-56).
      await expect(page.locator(".navbar a", {hasText: "Data & docs"})).toHaveCount(1);
      await expect(page.locator(".navbar a.nav-link", {hasText: "Data & docs"}), name).toHaveClass(/\bactive\b/);
      await expect(page.locator(".navbar a.nav-link", {hasText: "Data & docs"}), name).toHaveAttribute("aria-current", /page|true/);
    }
    await open(page, "ontime");
    await expect(page.locator("nav.docs-nav")).toHaveCount(0);
    await expect(page.locator('.navbar [aria-current="page"]')).toHaveText("Trends");
  });

  test("Methods, Limits and Codebook share one layout", async ({page}, info) => {
    desktopOnly({}, info);
    const sizes = {};
    for (const name of ["methods", "limits", "codebook"]) {
      await open(page, name);
      sizes[name] = await page.locator("main").evaluate(m => {
        const r = m.getBoundingClientRect();
        return {left: Math.round(r.left), width: Math.round(r.width), h1: getComputedStyle(m.querySelector("h1")).fontSize};
      });
    }
    expect(sizes.limits).toEqual(sizes.methods);
    expect(sizes.codebook).toEqual(sizes.methods);
  });

  test("the docs search finds a section and opens it", async ({page, problems}) => {
    const asked = [];
    page.on("request", r => asked.push(new URL(r.url()).pathname));
    await open(page, "glossary");
    // The index loads only when the box is used.
    expect(asked.filter(p => p.endsWith("docs-search.json"))).toEqual([]);
    const box = page.getByRole("combobox", {name: "Search the data and docs pages"});
    await box.fill("timepoints printed");
    const first = page.locator("#docs-search-list [role=option]").first();
    await expect(first).toBeVisible();
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await box.press("ArrowDown");
    await expect(box).toHaveAttribute("aria-activedescendant", "docs-search-list-0");
    await box.press("Enter");
    await expect(page).toHaveURL(/(methods|limits|codebook|glossary|quality|predictions|explore|data)\.html(#\S+)?$/);
    // The result opens a heading that is on the page.
    await page.waitForLoadState("load");
    expect(await page.evaluate(() => !location.hash || document.getElementById(decodeURIComponent(location.hash.slice(1))) != null)).toBe(true);
    // Words that are nowhere say so.
    await open(page, "methods");
    await page.getByRole("combobox", {name: "Search the data and docs pages"}).fill("zzqx nowhere");
    await expect(page.locator("#docs-search .jump-status")).toHaveText("No section matches. Try fewer or other words.");
    await expect(page.locator("#docs-search-list")).toBeHidden();
    await expectClean(page, problems);
  });

  test("the docs search ranks a section whose title has the words first", async ({page}) => {
    await open(page, "methods");
    const got = await page.evaluate(async () => {
      const {search, searchItems} = await import("./docs-search.js");
      const items = searchItems({items: [
        {page: "Methods", title: "Collection", href: "methods.html#collection", text: "how the on time window is set"},
        {page: "Limits", title: "On-time window", href: "limits.html#w", text: "one minute early"},
        {page: "Codebook", title: "Files", href: "codebook.html#f", text: "nothing about it"},
      ]});
      return [search(items, "on time window").map(i => i.href), search(items, "").length, search(items, "Collectión").map(i => i.href)];
    });
    expect(got).toEqual([["limits.html#w", "methods.html#collection"], 0, ["methods.html#collection"]]);
  });

  test("the tabs work from the keyboard", async ({page, problems}, info) => {
    desktopOnly({}, info);
    await open(page, "quality");
    await page.locator("nav.docs-nav a", {hasText: "Data quality"}).focus();
    await page.keyboard.press("Tab");
    await expect(page.locator("nav.docs-nav a", {hasText: "Predictions"})).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/predictions\.html$/);
    await expectClean(page, problems);
  });

  // On a phone and a tablet the list is one closed menu (Figma 28:173, 28:200, 30:531).
  const PAGES = [["quality", "Data quality"], ["predictions", "Predictions"], ["explore", "Explore with SQL"], ["data", "Download data"], ["methods", "Methods"],
                 ["limits", "Limits & corrections"], ["codebook", "Codebook"], ["glossary", "Glossary"]];
  const picker = page => page.getByRole("button", {name: /^Data and docs page: /});
  const links = page => page.locator("nav.docs-nav a");

  test("on a phone the menu is closed, names the open page, and leads to every page and back to itself", async ({page, problems}, info) => {
    phoneOnly({}, info);
    test.setTimeout(90_000);
    await open(page, "quality");
    for (const [i, [, name]] of PAGES.entries()) {
      const [next, nextName] = PAGES[(i + 1) % PAGES.length];
      await expect(picker(page)).toHaveAccessibleName(`Data and docs page: ${name}`);
      await expect(picker(page)).toHaveAttribute("aria-expanded", "false");
      await expect(links(page).first()).toBeHidden();
      await picker(page).tap();
      await expect(picker(page)).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("navigation", {name: "Data and docs"}).getByRole("link")).toHaveText(TABS);
      await expect(page.locator('nav.docs-nav a[aria-current="page"]')).toHaveText(name);
      await links(page).filter({hasText: nextName}).tap();
      await expect(page).toHaveURL(new RegExp(`/${next}\\.html$`));
      // The page opens at its top.
      expect(await page.evaluate(() => scrollY)).toBe(0);
    }
    await expectClean(page, problems);
  });

  test("the menu works by keyboard: it opens, Escape gives the focus back, and Back returns to it", async ({page, problems}, info) => {
    phoneOnly({}, info);
    await open(page, "methods");
    await picker(page).focus();
    await page.keyboard.press("Enter");
    // The links follow the menu, in order, and are all reached.
    for (const [, name] of PAGES) { await page.keyboard.press("Tab"); await expect(links(page).filter({hasText: name})).toBeFocused(); }
    await page.keyboard.press("Escape");
    await expect(picker(page)).toBeFocused();
    await expect(picker(page)).toHaveAttribute("aria-expanded", "false");
    await expect(links(page).first()).toBeHidden();
    // Closed, the keyboard goes past it to the search.
    await page.keyboard.press("Tab");
    await expect(page.locator("#docs-search-input")).toBeFocused();
    await picker(page).focus();
    await page.keyboard.press(" ");
    await links(page).filter({hasText: "Codebook"}).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/codebook\.html$/);
    await page.goBack();
    await expect(page).toHaveURL(/methods\.html$/);
    await expect(picker(page)).toHaveAttribute("aria-expanded", "false");
    await expect(picker(page)).toBeFocused();
    await expect(picker(page)).toBeInViewport();
    await page.goForward();
    await expect(picker(page)).toHaveAccessibleName(/Codebook$/);
    await expectClean(page, problems);
  });

  for (const [width, text] of [[320, "100%"], [320, "200%"], [390, "100%"], [768, "100%"], [991, "100%"]]) {
    test(`at ${width} pixels with text at ${text} no name in the menu is cut, and each is large enough to press`, async ({page}, info) => {
      phoneOnly({}, info);
      await page.setViewportSize({width, height: 844});
      await open(page, "limits");
      await page.evaluate(size => document.documentElement.style.setProperty("font-size", size, "important"), text);
      await picker(page).click();
      const parts = await page.locator(".docs-pick, nav.docs-nav a").evaluateAll(all => all.map(n => {
        const r = n.getBoundingClientRect(), words = document.createRange();
        words.selectNodeContents(n.lastChild);
        const w = words.getBoundingClientRect();
        return {name: n.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height, inside: w.left >= r.left && w.right <= r.right + .5 && w.top >= r.top && w.bottom <= r.bottom, spill: n.scrollWidth - n.clientWidth};
      }));
      expect(parts).toHaveLength(9);
      for (const [i, p] of parts.entries()) {
        expect(p.left, p.name).toBeGreaterThanOrEqual(0);
        expect(p.right, p.name).toBeLessThanOrEqual(width);
        expect(p.height, p.name).toBeGreaterThanOrEqual(44);
        expect(p.inside, `${p.name} is whole`).toBe(true);
        expect(p.spill, p.name).toBeLessThanOrEqual(1);
        if (i > 1) expect(p.top, `${p.name} under the one before`).toBeGreaterThanOrEqual(parts[i - 1].bottom - 1);
      }
      expect(await page.evaluate(w => document.documentElement.scrollWidth - w, width)).toBeLessThanOrEqual(0);
    });
  }

  test("on a phone an address or a choice in the list of sections puts the part right under what stays at the top", async ({page}, info) => {
    phoneOnly({}, info);
    // The part's own top, and the lowest edge of what covers the top of the window (the header, the list of sections).
    const gap = id => page.evaluate(id_ => {
      const cover = [document.querySelector("#quarto-header"), document.querySelector(".docs-toc-fold")].filter(Boolean).map(n => n.getBoundingClientRect()).filter(r => r.top <= 80 && r.bottom > 0 && r.top >= -5);
      return document.getElementById(id_).getBoundingClientRect().top - Math.max(0, ...cover.map(r => r.bottom));
    }, id);
    const right = async (id, what) => {
      await expect.poll(async () => { const a = await gap(id); await page.waitForTimeout(250); return Math.abs(a - await gap(id)) < 1; }, what).toBe(true);
      const g = await gap(id);
      expect(g, `${what}: not covered`).toBeGreaterThanOrEqual(-1);
      expect(g, `${what}: not far below`).toBeLessThanOrEqual(90);
    };
    for (const [name, id] of [["quality", "rider-alerts"], ["predictions", "by-route-and-stop"], ["explore", "workspace"], ["data", "files-for-one-day"], ["methods", "validation"],
                              ["limits", "corrections"], ["codebook", "parsed-tables"], ["glossary", "all"]]) {
      await open(page, name, {hash: `#${id}`});
      await right(id, `${name}#${id}`);
    }
    await open(page, "methods");
    await page.locator(".docs-toc-fold > summary").tap();
    await page.locator(".docs-toc-fold").getByRole("link", {name: "7. Prediction accuracy"}).tap();
    await expect(page).toHaveURL(/#prediction-accuracy$/);
    await right("prediction-accuracy", "a choice in the list");
  });

  test("without scripts the list stays a row of links, each whole and pressable", async ({browser, baseURL}, info) => {
    phoneOnly({}, info);
    const context = await browser.newContext({javaScriptEnabled: false, viewport: {width: 390, height: 844}, baseURL}), page = await context.newPage();
    await page.goto("quality.html");
    await expect(page.locator(".docs-pick")).toBeHidden();
    await expect(links(page)).toHaveText(TABS);
    await links(page).last().scrollIntoViewIfNeeded();
    await links(page).last().click();
    await expect(page).toHaveURL(/glossary\.html$/);
    await context.close();
  });
});

test.describe("the status pill", () => {
  test("names the collector's state and the date the figures run through, on every page", async ({page, problems}) => {
    for (const name of ["index", "ontime", "data"]) {
      await open(page, name);
      const pill = page.locator("#status-pill");
      await expect(pill.locator(".status-state")).toHaveText("Collecting");
      await expect(pill.locator(".status-date")).toHaveText(" · Through Nov 20");
      await expect(pill.locator(".status-date")).toHaveAttribute("data-date", "2026-11-20");
    }
    await expectClean(page, problems);
  });

  test.describe("when the status cannot be read", () => {
    test.use({status: "down"});
    test("says so, and logs nothing but the failed request", async ({page, problems}) => {
      await open(page, "ontime");
      await expect(page.locator("#status-pill .status-state")).toHaveText("Status unknown");
      await expect(page.locator("#status-pill")).toHaveClass(/\bunknown\b/);
      expect(problems.filter(p => !/Failed to load resource/.test(p))).toEqual([]);
    });
  });

  test.describe("when the collector is behind", () => {
    test.use({status: [{feed: "vehiclePositions", last_ok_age_s: 3000}]});
    test("says it is delayed, and still gives the figures' date", async ({page}) => {
      await open(page, "stops");
      await expect(page.locator("#status-pill .status-state")).toHaveText("Collector delayed");
      await expect(page.locator("#status-pill")).toHaveClass(/\bdown\b/);
      await expect(page.locator("#status-pill .status-date")).toHaveText(" · Through Nov 20");
    });
  });

  test("asks the collector at most every 5 minutes, and not while the tab is hidden", async ({page, asked}) => {
    await page.clock.install();
    await open(page, "ontime");
    const askedStatus = () => asked.filter(u => new URL(u).hostname.endsWith(".supabase.co")).length;
    const first = askedStatus();
    expect(first).toBe(1);
    await page.clock.fastForward("04:00");
    expect(askedStatus()).toBe(first);
    await page.clock.fastForward("01:30");
    await expect.poll(askedStatus).toBe(first + 1);
    const setHidden = hidden => page.evaluate(h => {
      Object.defineProperty(document, "hidden", {configurable: true, get: () => h});
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await setHidden(true);
    await page.clock.fastForward("20:00");
    expect(askedStatus()).toBe(first + 1);
    await setHidden(false);
    await expect.poll(askedStatus).toBe(first + 2);
    await setHidden(true);
    await setHidden(false);
    expect(askedStatus()).toBe(first + 2);
  });

  test("the pill's date and the footer's date are the same day", async ({page}) => {
    await open(page, "routes");
    const pill = await page.locator("#status-pill .status-date").getAttribute("data-date");
    const foot = await page.locator("#data-through").getAttribute("data-date");
    expect(pill).toBe(foot);
  });
});

test.describe("resizing and turning the screen", () => {
  test.beforeEach(desktopOnly);

  test("keeps the picked route, the same map, the reader's zoom and open sections", async ({page, problems}) => {
    await open(page, "routes", {hash: "#60"});
    await page.locator(".route-map").evaluate(n => (n.dataset.mark = "same-map"));
    await page.locator(".leaflet-control-zoom-in").click();
    await page.waitForTimeout(400);
    // Leaflet keeps its zoom as the scale of this element.
    const zoom = () => page.locator(".route-map .leaflet-proxy").evaluate(n => n.style.transform.match(/scale\(([^)]+)\)/)[1]);
    const before = await zoom();
    await page.locator("details.as-table").first().evaluate(n => (n.open = true));

    for (const width of [800, 390, 1280]) {
      await page.setViewportSize({width, height: 900});
      await settle(page);
      await page.waitForTimeout(250);
      await expect(page.locator("#route-select")).toHaveValue(/.+/);
      await expect(page.locator("#route-detail h2")).toContainText("Route 60");
      await expect(page.locator(".route-map")).toHaveAttribute("data-mark", "same-map");
      await expect(page.locator(".route-map")).toHaveCount(1);
    }
    expect(await zoom()).toBe(before);
    expect(await page.locator("details.as-table").first().evaluate(n => n.open)).toBe(true);
    await expectClean(page, problems);
  });

  test("the navbar stays one row with the whole name at laptop widths", async ({page}) => {
    // Neon's review (December 2): at 1,000 px the name was cut to "Open
    // Island Transit D" and "Data & Docs" wrapped onto three lines.
    await open(page, "index");
    for (const width of [992, 1000, 1100, 1200, 1259, 1280, 1300, 1319, 1320, 1440]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(150);
      const m = await page.evaluate(() => {
        const bar = document.querySelector(".navbar");
        const title = document.querySelector(".navbar .navbar-title");
        const links = [...document.querySelectorAll(".navbar .navbar-nav .nav-link")];
        const tall = links.filter(a => a.getBoundingClientRect().height > 48).map(a => a.textContent.trim());
        // The name was cut by its container, not by itself.
        const box = title.closest(".navbar-brand-container") ?? title.parentElement;
        const clipped = title.scrollWidth > title.clientWidth + 1 || box.scrollWidth > box.clientWidth + 1
          || title.getBoundingClientRect().right > box.getBoundingClientRect().right + 1;
        return {height: bar.getBoundingClientRect().height, clipped, tall};
      });
      expect(m.height, `navbar height at ${width}px`).toBeLessThan(76);
      expect(m.clipped, `name clipped at ${width}px`).toBe(false);
      expect(m.tall, `links on more than one line at ${width}px`).toEqual([]);
    }
  });

  test("charts redraw to fit and never spill past the page", async ({page}) => {
    await open(page, "quality");
    for (const width of [1280, 700, 360]) {
      await page.setViewportSize({width, height: 900});
      await settle(page);
      await page.waitForTimeout(250);
      const spill = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(spill, `sideways scroll at ${width}px`).toBeLessThanOrEqual(1);
    }
  });
});

test.describe("the home page map", () => {
  test("each route is a link under the map, named with its figure", async ({page}) => {
    await open(page, "index");
    const link = page.locator(".route-links a", {hasText: /^60$/});
    await expect(link).toHaveAttribute("aria-label", /Route 60: .*(on time|too few)/i);
    await link.click();
    await expect(page).toHaveURL(/routes\.html#60$/);
  });

  test("a tap on a route opens a card with a link and stays on the page", async ({page}, info) => {
    phoneOnly({}, info);
    await open(page, "index");
    await page.locator(".route-map").scrollIntoViewIfNeeded();
    const line = page.locator(".route-hit").last();
    // Tap a point that is on the line itself, halfway along it.
    const point = await line.evaluate(n => {
      const p = n.getPointAtLength(n.getTotalLength() / 2);
      const m = n.getScreenCTM();
      return {x: p.x * m.a + m.e, y: p.y * m.d + m.f};
    });
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.locator(".map-card .leaflet-popup-content a")).toBeVisible();
    await expect(page).toHaveURL(/index\.html$/);
  });
});

test.describe("terms that explain themselves", () => {
  test("open on focus, close on Escape, and are described to screen readers", async ({page}) => {
    await open(page, "quality");
    const term = page.locator(".term", {hasText: "nonresponse"});
    await expect(term).toHaveAttribute("role", "button");
    const describedBy = await term.getAttribute("aria-describedby");
    await expect(page.locator(`#${describedBy}`)).toContainText("should be there but is missing");
    await term.focus();
    const tip = page.locator(".term-tip");
    await expect(tip).toBeVisible();
    await expect(tip).toContainText("should be there but is missing");
    await page.keyboard.press("Escape");
    await expect(tip).toBeHidden();
    await expect(term).toBeFocused();
    // The box never hangs off the edge of the screen.
    await page.keyboard.press("Enter");
    await expect(tip).toBeVisible();
    const box = await tip.boundingBox();
    const width = page.viewportSize().width;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  });
});

test.describe("tables", () => {
  test("sort from the keyboard and say how they are sorted", async ({page}) => {
    await open(page, "routes");
    await page.locator("#route-detail details.all-routes > summary").click();
    const header = page.locator("#route-detail th", {hasText: "On time"});
    await expect(header).toHaveAttribute("aria-sort", "none");
    await header.locator("button").focus();
    await page.keyboard.press("Enter");
    await expect(header).toHaveAttribute("aria-sort", "descending");
    const shares = await page.locator("#route-detail tbody tr td:nth-child(3)").allInnerTexts();
    const numbers = shares.filter(t => t !== "–").map(t => parseFloat(t));
    expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
    // Missing values stay at the bottom whichever way the column runs.
    await page.keyboard.press("Enter");
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    const again = await page.locator("#route-detail tbody tr td:nth-child(3)").allInnerTexts();
    expect(again.indexOf("–") === -1 || again.lastIndexOf("–") === again.length - 1).toBe(true);
  });

  test("the band column sorts by band, best first", async ({page}) => {
    await open(page, "routes");
    await page.locator("#route-detail details.all-routes > summary").click();
    const header = page.locator("#route-detail th", {hasText: "Band"});
    await header.locator("button").click();
    await header.locator("button").click();
    await expect(header).toHaveAttribute("aria-sort", /ending/);
    const bands = await page.locator("#route-detail tbody tr td:last-child").allInnerTexts();
    const rank = t => (/80%/.test(t) ? 3 : /60 to/.test(t) ? 2 : /Under/.test(t) ? 1 : 0);
    const ranks = bands.map(rank);
    const sorted = [...ranks].sort((a, b) => a - b);
    expect(ranks.join() === sorted.join() || ranks.join() === sorted.reverse().join()).toBe(true);
  });
});

test.describe("days that need special handling", () => {
  for (const scenario of ["holiday-False", "holiday-false"]) {
    test(`a holiday is listed as a day without service (${scenario})`, async ({page}) => {
      await useScenario(page, scenario);
      await open(page, "quality");
      const row = page.locator("details.more", {hasText: "All days"}).locator("tbody tr", {hasText: "November 26, 2026"});
      await page.locator("details.more > summary", {hasText: "All days"}).click();
      await expect(row).toContainText("No service (holiday)");
      // The day's grades at the top stay those of the last day with service.
      await expect(page.locator("main")).toContainText("These grades are for November 20, 2026");
    });
  }

  test("the day's grades say how many trips and departures are missing, each of its own total", async ({page}) => {
    await open(page, "quality");
    const grades = page.locator(".slot-stats");
    await expect(grades).toContainText("we timed 2,435 of 2,725 scheduled timetable departures. The other 290 are untimed.");
    await expect(grades.locator(".stat").first()).toContainText("of 341 scheduled trips appeared in the feed around their scheduled time. 10 did not. A trip we did not see may still have run.");
  });

  // What the grades say when the day's file gives these counts.
  const gradesWith = async (page, change) => {
    await page.route("**/data/quality/days/2026-11-20.json", async route => {
      const day = await (await route.fetch()).json();
      change(day.coverage, day.events.stop_coverage.timepoints);
      await route.fulfill({json: day});
    });
    await open(page, "quality");
    const grades = page.locator(".slot-stats");
    return {note: grades.locator("p.note").first(), trips: grades.locator(".stat").first()};
  };

  for (const [name, gone] of [["null", o => { o.observed = null; }], ["left out", o => { delete o.observed; }]]) {
    test(`an unknown count is never read as missing trips or departures (${name})`, async ({page}) => {
      const {note, trips} = await gradesWith(page, (coverage, timed) => {
        gone(timed);
        if (name === "null") coverage.observed_scheduled_trips = null;
        else delete coverage.observed_scheduled_trips;
      });
      await expect(note).toContainText("We can't say how many departures were timed that day");
      await expect(note).not.toContainText("untimed");
      await expect(note).not.toContainText("2,725");
      await expect(trips).toContainText("The number that did not is not available.");
      await expect(trips).not.toContainText("341 did not");
    });
  }

  test("none missing and one missing are said as such", async ({page}) => {
    const {note, trips} = await gradesWith(page, (coverage, timed) => {
      coverage.observed_scheduled_trips = coverage.scheduled_trips;
      coverage.trip_coverage = 1;
      timed.observed = timed.scheduled - 1;
    });
    await expect(note).toContainText("we timed 2,724 of 2,725 scheduled timetable departures. The other one is untimed.");
    await expect(trips.locator(".value")).toHaveText("100.0%");
    await expect(trips).toContainText("of 341 scheduled trips appeared");
    await expect(trips).not.toContainText(/did not|available/);
  });

  test("a trip share, its total and its missing trips come from the same file", async ({page}) => {
    const {trips} = await gradesWith(page, coverage => {
      Object.assign(coverage, {scheduled_trips: 200, observed_scheduled_trips: 199, trip_coverage: 0.995});
    });
    await expect(trips.locator(".value")).toHaveText("99.5%");
    await expect(trips).toContainText("of 200 scheduled trips appeared in the feed around their scheduled time. One did not.");
  });

  test("a missing figure is shown as missing, never as 100%", async ({page}) => {
    await useScenario(page, "long");
    await page.route("**/data/quality/daily.csv", async route => {
      const response = await route.fetch();
      const text = await response.text();
      const lines = text.trim().split("\n");
      const columns = lines[0].split(",");
      const cells = lines.at(-1).split(",");
      cells[columns.indexOf("off_shape_share")] = "";
      await route.fulfill({body: [...lines.slice(0, -1), cells.join(",")].join("\n")});
    });
    await open(page, "quality");
    const stat = page.locator(".stat", {hasText: "Do buses follow the route shape?"});
    await expect(stat.locator(".value")).toHaveText("–");
  });

  test("with one day of data the pages say a line needs a second day", async ({page, problems}) => {
    await useScenario(page, "one-day");
    await open(page, "ontime");
    await expect(page.locator("main")).toContainText("once a second day comes in");
    // The built site holds only the latest day's detail file, so the detail
    // of this made-up first day is missing; the page is built to expect that.
    await expectClean(page, problems.filter(p => !/Failed to load resource.*404/.test(p)));
  });

  test("a long history offers the last 90 days and all of it", async ({page}) => {
    // Since Neon's review (December 2) Trends has one daily chart, which the
    // chips above it drive; "Last 90 days" appears once there are 90 days.
    await useScenario(page, "long");
    await open(page, "ontime");
    await page.locator("#over-time > summary").click();
    await expect(page.getByRole("button", {name: "Last 90 days"})).toBeVisible();
    await page.getByRole("button", {name: /^All time/}).click();
    await settle(page);
    const overTime = page.locator("#over-time details.as-table").first();
    await overTime.locator("summary").click();
    await expect(overTime.locator(".show-more")).toContainText("120");
  });

  test("a schedule change is explained where the figures start over", async ({page}) => {
    await useScenario(page, "schedule-change");
    await open(page, "index");
    await expect(page.locator(".slot-detail .cell .detail-lead")).toContainText("changed its schedule on December 27, 2026");
    // In its first week it is in view on a phone too, with nothing to press.
    await expect(page.locator(".slot-detail .cell .detail-lead")).toBeVisible();
  });

  test("a schedule change more than a week old moves into the fold", async ({page}) => {
    await useScenario(page, "old-schedule-change");
    await open(page, "index");
    await expect(page.locator(".slot-detail .cell .detail-lead")).not.toContainText("changed its schedule");
    await openBehind(page);
    await page.locator("details.sure > summary").click();
    await expect(page.locator("details.sure")).toContainText("changed its schedule on November 1, 2026");
  });
});

test.describe("the collector pill", () => {
  // The home page's own collector badge repeated the pill and was removed
  // after Neon's review (December 2); what only it said moved into the pill.
  test.describe("when the site's figures have fallen behind", () => {
    test.use({status: [{feed: "vehiclePositions", last_ok_age_s: 7, site_data_through: "2026-01-02"}]});
    test("says which day the figures run through", async ({page}) => {
      await open(page, "index");
      await expect(page.locator("#status-pill .status-state")).toHaveText("Collecting");
      await expect(page.locator("#status-pill")).toHaveAttribute("title", /^The live site has data through January 2, 2026, \d+ days ago\.$/);
      await expect(page.locator("#status-pill .status-behind")).toContainText("the live site has data through January 2, 2026");
    });
  });

  test("the home page has no second collector badge", async ({page}) => {
    await open(page, "index");
    await expect(page.locator("#live")).toHaveCount(0);
  });
});

test.describe("loading", () => {
  test("the map library comes from the site itself, minified, and tiles load once", async ({page, asked}) => {
    await open(page, "index");
    expect(asked.filter(u => /leaflet/.test(u))).toEqual([]);
    const tiles = asked.filter(u => u.includes("basemaps.cartocdn.com/rastertiles/"));
    expect(tiles.length).toBeGreaterThan(0);
    expect(new Set(tiles).size).toBe(tiles.length);
    // CARTO refuses tiles without a key (a watermark since September 25, 2026).
    expect(tiles.every(u => /^cb1_\w+$/.test(new URL(u).searchParams.get("key") ?? ""))).toBe(true);
    const zooms = new Set(tiles.map(u => new URL(u).pathname.split("/")[3]));
    expect([...zooms]).toHaveLength(1);
  });

  for (const name of ["index", "routes"]) {
    test(`a tile server that never answers does not hold up ${name}`, async ({page}) => {
      // The tiles are another server's. If it is slow or silent the map has
      // no background, but the page still finishes loading and still works.
      let asked = 0;
      await page.route("https://basemaps.cartocdn.com/**", () => { asked++; });
      const before = asked;
      await page.goto(`${name}.html`, {waitUntil: "load", timeout: 15_000});
      expect(before).toBe(0);
      await expect(page.locator(".route-map .route-line").first()).toBeAttached();
      await expect(page.locator(".route-links a, #route-select").first()).toBeVisible();
      // Tiles are asked for, but only after the page has loaded.
      await expect.poll(() => asked).toBeGreaterThan(0);
    });
  }

  test("a tile server that refuses tiles gives way to OpenStreetMap's", async ({page, asked, problems}) => {
    await page.route("https://basemaps.cartocdn.com/**", route => route.abort());
    await open(page, "routes");
    await expect.poll(() => asked.filter(u => u.startsWith("https://tile.openstreetmap.org/")).length)
      .toBeGreaterThan(0);
    const credit = page.locator(".leaflet-control-attribution");
    await expect(credit).toContainText("OpenStreetMap");
    await expect(credit).not.toContainText("CARTO");
    expect(problems.filter(p => !/Failed to load resource/.test(p))).toEqual([]);
  });

  for (const name of ["index", "routes"]) {
    test(`without stylesheets the map on ${name} keeps its size and fetches no tiles`, async ({page, asked}) => {
      // Page readers often skip stylesheets. Leaflet's stylesheet is what
      // keeps the tiles inside the map's box; without it, and without a
      // height set on the box itself, each tile made the box taller and a
      // taller map asked for more tiles, thousands of them.
      await page.route(/\.css(\?|$)/, route => route.fulfill({body: "", contentType: "text/css"}));
      await page.goto(`${name}.html`, {waitUntil: "load", timeout: 15_000});
      const map = page.locator(".route-map");
      await expect(map.locator(".route-line").first()).toBeAttached();
      await expect(page.locator("h1")).toBeVisible();
      await page.waitForTimeout(1500);
      expect(await map.evaluate(n => n.clientHeight)).toBeLessThanOrEqual(640);
      expect(asked.filter(u => u.includes("basemaps.cartocdn.com"))).toHaveLength(0);
    });
  }

  for (const name of PAGES) {
    test(`${name} does not jump while its figures arrive`, async ({page}) => {
      // Layout shift as browsers score it (Lighthouse calls 0.1 good); every
      // part drawn after loading has its space held (_components.scss).
      await page.addInitScript(() => {
        window.__shift = 0;
        new PerformanceObserver(list => {
          for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value;
        }).observe({type: "layout-shift", buffered: true});
      });
      await open(page, name);
      expect(await page.evaluate(() => window.__shift), `layout shift on ${name}`).toBeLessThan(0.05);
    });
  }
});

test.describe("loading on a slow device", () => {
  // The layout shift of a processor six times slower, where each part is drawn
  // in a frame of its own (EXTRA-V14: Compare moved by 0.10 and Stops by 0.07; Replay since its first screen).
  for (const name of ["compare", "stops", "replay"]) {
    test(`${name} does not jump while its figures arrive, a part at a time`, async ({page}) => {
      const client = await page.context().newCDPSession(page);
      await client.send("Emulation.setCPUThrottlingRate", {rate: 6});
      await page.addInitScript(() => {
        window.__shift = 0;
        new PerformanceObserver(list => {
          for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value;
        }).observe({type: "layout-shift", buffered: true});
      });
      await open(page, name);
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => window.__shift), `layout shift on ${name}`).toBeLessThan(0.05);
    });
  }
});

test.describe("narrow screens", () => {
  test.beforeEach(phoneOnly);
  for (const name of PAGES) {
    test(`${name} never scrolls sideways at 320 or 390 pixels`, async ({page}) => {
      // Long file names wrap, wide tables and code scroll inside their own
      // box; the page itself is never wider than the screen.
      for (const width of [320, 390]) {
        await page.setViewportSize({width, height: 800});
        await open(page, name);
        for (const d of await page.locator("main details").all()) await d.evaluate(n => (n.open = true));
        await page.waitForTimeout(150);
        const spill = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(spill, `sideways scroll on ${name} at ${width}px`).toBeLessThanOrEqual(0);
      }
    });
  }
});

test.describe("before the scripts run", () => {
  test("the home page shows the headline figure without JavaScript", async ({browser, baseURL}) => {
    const context = await browser.newContext({javaScriptEnabled: false, baseURL});
    const page = await context.newPage();
    // Nothing outside the site is needed to read the figure.
    await page.route(url => url.origin !== new URL(baseURL).origin, route => route.abort());
    await page.goto("index.html");
    const plain = page.locator(".slot-headline .headline-static");
    // The Overview's first screen (P4, Figma 4:3): the figure with one decimal and the frame's sentence.
    await expect(plain.locator(".big")).toHaveText("68.4%");
    await expect(plain).toContainText("2,390 of 3,492 timed departures were on time.");
    await context.close();
  });

  test("the drawn headline replaces the plain copy", async ({page}) => {
    await open(page, "index");
    await expect(page.locator(".headline-static")).toBeHidden();
    await expect(page.locator(".slot-headline .cell .headline .big")).toHaveText("68.4%");
    await expect(page.locator(".slot-headline .cell .big-label")).toHaveText("2,390 of 3,492 timed departures were on time.");
  });

  test("every page's description and link preview carry the figure", async ({page, request}) => {
    for (const name of PAGES) {
      await page.goto(`${name}.html`, {waitUntil: "domcontentloaded"});
      const meta = sel => page.locator(sel).getAttribute("content");
      const sentence = "68% of Island Transit's timed bus departures left on time (1 minute early to 5 minutes late) over the last 2 service days, through November 20, 2026.";
      for (const sel of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) {
        expect(await meta(sel), `${sel} on ${name}`).toMatch(new RegExp(`^${sentence.replace(/[.()]/g, "\\$&")} \\S`));
      }
      expect(await meta('meta[property="og:image:alt"]')).toBe(sentence);
      const image = await meta('meta[property="og:image"]');
      expect(image).toMatch(/\/social-card-[0-9a-f]{12}\.png$/);
      expect(await meta('meta[name="twitter:image"]')).toBe(image);
      // The card is served by the site under the same name.
      const card = await request.get(new URL(image).pathname.slice(1));
      expect(card.ok()).toBe(true);
      expect(card.headers()["content-type"]).toBe("image/png");
    }
  });
});

test.describe("nothing invisible takes the keyboard focus", () => {
  for (const name of ["index", "routes", "ontime", "quality", "data"]) {
    test(`every control on ${name} that can be focused can be seen`, async ({page}) => {
      await open(page, name);
      for (const d of await page.locator("details").all()) await d.evaluate(n => (n.open = true));
      const tiny = await page.evaluate(() =>
        [...document.querySelectorAll("a[href], button, input, select, summary, [tabindex]:not([tabindex='-1'])")]
          // Only what the Tab key stops on: Quarto's code lines carry empty
          // anchors with tabindex -1, which it does not.
          .filter(n => n.checkVisibility() && n.tabIndex >= 0 && !n.closest(".visually-hidden-focusable"))
          .map(n => [n.tagName, n.className?.baseVal ?? n.className, n.getBoundingClientRect()])
          .filter(([, , b]) => b.width < 8 || b.height < 8)
          .map(([tag, cls, b]) => `${tag}.${cls} ${Math.round(b.width)}x${Math.round(b.height)}`));
      expect(tiny).toEqual([]);
    });
  }
});

test.describe("the keyboard focus is always marked", () => {
  // Enough presses to walk the longest page to its end (stops: about 150
  // stops); the walk ends sooner when the focus comes back round.
  const PRESSES = 400;
  for (const name of PAGES) {
    test(`every Tab stop on ${name} draws a visible focus mark`, async ({page}) => {
      await open(page, name);
      // How each element looks without the focus, to tell a focus ring
      // drawn as a shadow or an underline from one it always has.
      await page.evaluate(() => {
        const plain = new Map();
        for (const n of document.querySelectorAll("*")) {
          if (n.tabIndex < 0) continue;
          const s = getComputedStyle(n);
          plain.set(n, {shadow: s.boxShadow, underline: s.textDecorationLine.includes("underline")});
        }
        window.__plainLook = plain;
        document.activeElement?.blur();
        window.scrollTo(0, 0);
      });
      const failures = [];
      let stops = 0;
      for (let i = 0; i < PRESSES; i++) {
        await page.keyboard.press("Tab");
        const stop = await page.evaluate(() => {
          let n = document.activeElement;
          while (n?.shadowRoot?.activeElement) n = n.shadowRoot.activeElement;
          if (!n || n === document.body || n === document.documentElement) return {done: true};
          if (!window.__seen) window.__seen = new Set();
          if (window.__seen.has(n)) return {done: true};
          window.__seen.add(n);
          const s = getComputedStyle(n);
          const b = n.getBoundingClientRect();
          const before = window.__plainLook.get(n);
          const clear = c => c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);
          const ring = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 && !clear(s.outlineColor);
          const shadow = s.boxShadow !== "none" && (!before || s.boxShadow !== before.shadow);
          const underline = s.textDecorationLine.includes("underline") && before && !before.underline;
          const inView = b.width > 0 && b.height > 0 && b.bottom > 0 && b.right > 0
            && b.top < innerHeight && b.left < innerWidth;
          const cls = typeof n.className === "string" ? n.className : n.className?.baseVal ?? "";
          const label = `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ""}${cls ? `.${cls.trim().split(/\s+/).join(".")}` : ""}`
            + ` "${(n.innerText || n.getAttribute("aria-label") || n.value || "").trim().slice(0, 40)}"`;
          const why = [];
          if (!(ring || shadow || underline)) why.push(`no focus mark (outline ${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor})`);
          if (!inView) why.push(`not in view (${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)})`);
          return {done: false, problem: why.length ? `${label}: ${why.join("; ")}` : null};
        });
        if (stop.done) break;
        stops++;
        if (stop.problem) failures.push(stop.problem);
      }
      test.info().annotations.push({type: "focus stops", description: `${name}: ${stops}`});
      expect(stops, "the Tab key reached something").toBeGreaterThan(0);
      expect(failures).toEqual([]);
    });
  }
});

test.describe("the download page", () => {
  test("links go straight to the files, not to pages about them", async ({page}) => {
    await open(page, "data");
    const daily = page.locator(".download-list a", {hasText: "quality/daily.csv"});
    await expect(daily).toHaveAttribute("href", /^https:\/\/raw\.githubusercontent\.com\/.+\/data\/quality\/daily\.csv$/);
  });

  test("lists every table with what one row is and where it lives", async ({page}) => {
    // One card per table in the catalog (the separate table of tables was
    // folded into it after Neon's review, December 2).
    await open(page, "data");
    const items = page.locator(".catalog-list .catalog-item");
    await expect(items).toHaveCount(12);
    const stops = items.filter({hasText: "Stop events"});
    await expect(stops).toContainText("one scheduled stop of one scheduled trip");
    await expect(stops.locator(".where")).toContainText("parsed-YYYY-MM");
  });

  test("shows the files of the day that is picked, with a link and a hash for each", async ({page}) => {
    await open(page, "data");
    await expect(page.locator("#file-day")).toHaveValue("2026-11-20");
    const table = page.getByRole("table", {name: "Files for November 20, 2026"});
    const row = table.locator("tbody tr", {hasText: "stop-events-2026-11-20.parquet"});
    await expect(row.locator("a")).toHaveAttribute("href", /releases\/download\/parsed-2026-11\/stop-events-2026-11-20\.parquet$/);
    await expect(row.locator(".hash span").first()).toHaveAttribute("title", /^[0-9a-f]{64}$/);
    await page.locator("#file-day").selectOption("2026-11-19");
    await expect(page.getByRole("table", {name: "Files for November 19, 2026"})).toBeVisible();
    await expect(page.locator("main")).toContainText("static-2026-11-19-trillium-2.zip");
  });

  test("each example has a button that copies it", async ({page, context}, info) => {
    test.skip(!info.project.name.startsWith("desktop"), "clipboard access is granted on the desk browser");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, "data");
    // "Python" exactly: the raw feed example's summary also names Python.
    const python = page.locator("details.more").filter({has: page.locator("summary").getByText("Python", {exact: true})});
    await python.locator("summary").click();
    const button = python.getByRole("button", {name: "Copy this code"});
    await button.click();
    await expect(button).toHaveText("Copied");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("import pandas as pd");
    expect(copied).toContain("files.csv");
  });

  test("still reads when the index and the dictionary are not published yet", async ({page, problems}) => {
    await page.route("**/data/files.csv", route => route.fulfill({status: 404, body: ""}));
    await page.route("**/data/datapackage.json", route => route.fulfill({status: 404, body: ""}));
    await open(page, "data");
    await expect(page.locator("main")).toContainText("The catalog can't be shown right now.");
    await expect(page.locator("main")).toContainText("The list of files can't be shown right now.");
    await expect(page.locator("#file-day")).toBeHidden();
    await expectClean(page, problems.filter(p => !/Failed to load resource.*404/.test(p)));
  });
});

test.describe("the period switch", () => {
  test("arrow keys move the choice, the chart follows, and the address keeps it", async ({page}) => {
    await open(page, "ontime");
    await page.locator("#over-time > summary").click();
    const group = page.getByRole("radiogroup", {name: "Show the figures by"});
    await expect(group.getByRole("radio", {name: "Day"})).toHaveAttribute("aria-checked", "true");
    await group.getByRole("radio", {name: "Day"}).focus();
    await page.keyboard.press("ArrowRight");
    await settle(page);
    await expect(group.getByRole("radio", {name: "Week"})).toHaveAttribute("aria-checked", "true");
    await expect(group.getByRole("radio", {name: "Week"})).toBeFocused();
    expect(new URL(page.url()).searchParams.get("period")).toBe("week");
    await expect(page.locator("main")).toContainText("Week of November 16, 2026");
    await page.keyboard.press("Home");
    await settle(page);
    await expect(page.locator("main")).toContainText("by scheduled hour (Pacific time)");
  });

  test("a link with a period opens on it", async ({page}) => {
    await open(page, "ontime", {query: "?period=month"});
    // The chart is closed until asked for; an address that names a period asks for it.
    await expect(page.getByRole("radio", {name: "Month"})).toBeVisible();
    await expect(page.getByRole("radio", {name: "Month"})).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("main")).toContainText("November 2026");
  });
});

test.describe("the home page headline", () => {
  test("pools the latest service days and says when it can first compare", async ({page}) => {
    await open(page, "index");
    // The period and the comparison are in "Behind the figure" since P4; the legend of the first screen names the parts.
    const head = page.locator(".slot-detail");
    await expect(head).toContainText("over the last 2 service days, through November 20, 2026");
    await expect(head).toContainText("A comparison with the previous period starts after 42 service days (28, plus 14 before them). So far: 2.");
    await expect(page.locator(".slot-headline .cell .ov-legend")).toContainText("On time");
    await expect(head.locator(".trust")).toHaveText("Our daily checks found nothing unusual in the data through November 20, 2026.");
    await expect(head.locator("a", {hasText: "How we measure"})).toHaveAttribute("href", "methods.html#on-time-performance");
    await expect(head.locator(".cell .counts")).toHaveText("That is 2,390 of the 3,492 timed departures, out of 3,929 scheduled.");
    // Two figures that the split bar and the counts do not already give.
    await expect(head.locator(".cell .stat-row dt")).toHaveText(["Median departure", "Untimed"]);
    await expect(head.locator(".cell .stat-row")).toContainText("437 of 3,929 scheduled");
  });

  test("folds how sure it is: chance, the missed departures, the worst case and why", async ({page}) => {
    await open(page, "index");
    await openBehind(page);
    const fold = page.locator(".slot-detail details.sure");
    await expect(fold).not.toHaveAttribute("open", "");
    await expect(fold.locator(".reason-bars")).toBeHidden();
    await fold.locator("summary").click();
    await expect(fold).toContainText("Chance: 95% range 65%–72%.");
    // The range draws trips, not days, and says that it is too narrow.
    await expect(fold).toContainText("The trips we timed are a sample");
    await expect(fold).toContainText("Trips that run late together make the true range wider.");
    await expect(fold).not.toContainText("Another set of days");
    await expect(fold).toContainText("We could not time 437 of the 3,929 scheduled departures (11%)");
    await expect(fold).toContainText("Adjusted for untimed departures: about 68% (95% range 65%–71%).");
    await expect(fold).toContainText("Hard limits: 61%–72%.");
    await expect(fold).toContainText("If every untimed departure was late, 61% of all scheduled departures left on time.");
    await expect(fold.locator(".sure-list > li")).toHaveCount(3);
    await expect(fold.locator(".reasons-title")).toHaveText("Why 437 departures were untimed");
    const bars = fold.locator(".reason-bars li");
    await expect(bars).toHaveCount(5);
    await expect(bars.first()).toContainText("No usable reports near stop");
    await expect(bars.first()).toContainText("156 (36%)");
    await expect(fold.locator("a", {hasText: "More on how sure we are"})).toHaveAttribute("href", "limits.html#how-sure");
  });

  test("says it can't weigh the missed departures yet when a weight is too large", async ({page}) => {
    await useScenario(page, "heavy-weights");
    await open(page, "index");
    await openBehind(page);
    const fold = page.locator(".slot-detail details.sure");
    await fold.locator("summary").click();
    await expect(fold).toContainText("so we do not adjust the share for them yet");
    await expect(fold).not.toContainText("Adjusted for untimed departures");
  });
});

test.describe("why departures weren't timed", () => {
  test("draws each reason by the hour departures were scheduled", async ({page, problems}) => {
    await useScenario(page, "hourly-reasons");
    await open(page, "quality");
    const slot = page.locator(".slot-untimed");
    const group = page.getByRole("radiogroup", {name: "Show the figures by"});
    await group.getByRole("radio", {name: "Hour"}).click();
    await expect(slot.locator("figure")).toHaveCount(6);
    await expect(slot.locator("p.note", {hasText: "not counted by hour"})).toHaveCount(0);
    await expect(slot.locator("p.note")).toContainText("in Pacific time, from November 19, 2026 to November 20, 2026");
    await expect(slot.locator("figure").first().locator("svg")).toBeVisible();
    await expectClean(page, problems);
  });

  test("follows each reason over the days, weeks and months", async ({page}) => {
    await open(page, "quality");
    const slot = page.locator(".slot-untimed");
    await expect(slot.locator("figure")).toHaveCount(5);
    await expect(slot.locator("figure").first()).toContainText("No usable reports near stop");
    const group = page.getByRole("radiogroup", {name: "Show the figures by"});
    await group.getByRole("radio", {name: "Hour"}).click();
    // A period file from before periods/0.6.0 has no reasons by hour. (The
    // visible note: the cell's hidden source holds the same words.)
    await expect(slot.locator("p.note", {hasText: "not counted by hour"})).toBeVisible();
    await group.getByRole("radio", {name: "Week"}).click();
    await expect(slot.locator("figure")).toHaveCount(5);
  });
});

test.describe("where the feed goes quiet", () => {
  test("says why, from the day files, and ranks the places", async ({page, problems}) => {
    await open(page, "quality");
    const more = page.locator("details.more", {has: page.locator("summary", {hasText: "Where the feed goes quiet"})});
    await more.locator("summary").click();
    await expect(more).toContainText("224 departures at timepoints were untimed this way");
    await expect(more.locator(".quiet-list > li").first()).toContainText("119: the bus kept reporting.");
    await expect(more).toContainText("never failed during these silences");
    await expect(more).toContainText(/most often on routes 2C .+, 1C .+ and 9 /);
    await expect(more).toContainText("No place shows buses losing their signal");
    const rows = more.locator("table tbody tr");
    await expect(rows.first()).toContainText("Harbor Station");
    await expect(rows.first()).toContainText("Layover at route end");
    expect(problems).toEqual([]);
  });
});

test.describe("parts of routes buses leave out", () => {
  test("lists the stops left out and the stretches buses do not drive", async ({page, problems}) => {
    await open(page, "quality");
    const more = page.locator("details.more", {has: page.locator("summary", {hasText: "Parts of routes buses leave out"})});
    await more.locator("summary").click();
    await expect(more).toContainText("116 departures at timepoints were untimed because the bus skipped that part of the route");
    await expect(more).toContainText("3 stops were skipped on nearly every trip");
    const stops = more.locator("table").first().locator("tbody tr");
    await expect(stops.first()).toContainText("1C · Cama Beach");
    await expect(stops.first()).toContainText("0%");
    const stretches = more.locator("table").nth(1);
    await expect(stretches).toContainText("2C · E Camano Dr at Shuksan Dr to E Camano Dr at Dallman Rd");
    await expect(stretches).toContainText("10.8 km");
    await expect(stretches).toContainText("No bus drove it");
    await expect(stretches).toContainText("Driven the other way");
    // Route 1 has the same stretch on two route shapes: one row.
    await expect(stretches.locator("tbody tr", {hasText: "1 · Barrington Dr at Walmart"})).toHaveCount(1);
    await expect(more).toContainText("A stop gets a time only when the bus came within 100 meters of it.");
    await expect(more).toContainText("is not counted as a scheduled departure, because nobody asked for it");
    // One sentence says the measurement changes no time; nothing contradicts it.
    await expect(more).toContainText("This comparison is a measurement only. It changes no published time.");
    await expect(more).not.toContainText("Since November 29");
    await expect(more).toContainText("quality/roads.json");
    expect(problems).toEqual([]);
  });
});

test.describe("rider alerts", () => {
  test("lists Island Transit's own alerts, with routes and dates", async ({page, problems}) => {
    await open(page, "quality");
    const slot = page.locator(".slot-alerts");
    await expect(slot.locator(".alerts-count")).toHaveText("3 alerts seen in Island Transit's feed on December 3, 2026.");
    const rows = slot.locator("table tbody tr");
    await expect(rows).toHaveCount(3);
    await expect(slot).toContainText("Freeland Holiday Parade");
    await expect(rows.filter({hasText: "Freeland Holiday Parade"})).toContainText("1, 60");
    await expect(rows.first()).toContainText("Detour");
    await expect(page.locator("#rider-alerts")).toBeVisible();
    await expect(page.locator("main")).toContainText("has sent no alerts since collection began");
    await expect(page.locator("main")).toContainText("No figure on this site uses these alerts yet.");
    expect(problems).toEqual([]);
  });

  test("says when no day is processed yet", async ({page}) => {
    await useScenario(page, "no-rider-alerts-yet");
    await open(page, "quality");
    await expect(page.locator(".slot-alerts")).toContainText("No day of rider alerts has been processed yet.");
  });

  test("keeps the page when the file is missing", async ({page}) => {
    await useScenario(page, "before-rider-alerts");
    await open(page, "quality");
    await expect(page.locator(".slot-alerts")).toContainText("The rider alerts can't be shown right now.");
    await expect(page.locator(".slot-untimed figure").first()).toBeVisible();
  });
});

test.describe("weight", () => {
  // The JavaScript a page loads, compressed as a server sends it, stays
  // within 450 KB (the plan of November 27, 2026; Lighthouse checks the same
  // budget in CI). Quarto's Observable runtime alone is 212 KB, so the pages
  // load a trimmed chart library (site/vendor/plot-0.6.11, about 95 KB)
  // instead of all of Plot and d3 (154 KB). The Download and Replay pages
  // need none.
  //
  // Each page also has a recorded figure (tests/site/budget.json, bytes). A
  // page that grows more than 4 KiB past its figure fails here until the
  // figure is changed on purpose: UPDATE_BUDGET=1 writes the measured figures
  // (run one project with one worker). No page loads a script from another server.
  const BUDGET_KB = 450, ROOM = 4096;
  const file = path.resolve(here, "budget.json");
  const recorded = JSON.parse(fs.readFileSync(file, "utf8"));
  test.describe.configure({mode: process.env.UPDATE_BUDGET ? "serial" : "parallel"});
  test("every page has a recorded figure", () => {
    expect(Object.keys(recorded.pages).sort()).toEqual([...PAGES].sort());
    expect(recorded.pages.replay, "Replay keeps 360 KiB").toBeLessThanOrEqual(360 * 1024);
  });
  for (const name of PAGES) {
    test(`${name} loads at most ${BUDGET_KB} KB of JavaScript, and no more than its recorded figure`, async ({page, baseURL}) => {
      const {gzipSync} = await import("node:zlib");
      const scripts = [], fonts = [];
      page.on("request", r => { if (r.resourceType() === "font") fonts.push(r.url()); });
      page.on("response", r => {
        if (/javascript/.test(r.headers()["content-type"] ?? "") || /\.m?js(\?|$)/.test(r.url())) scripts.push(r);
      });
      await open(page, name);
      await page.waitForLoadState("networkidle");
      let total = 0;
      const sizes = [];
      for (const r of scripts) {
        const body = await r.body().catch(() => Buffer.alloc(0));
        const bytes = gzipSync(body).length;
        total += bytes;
        sizes.push(`${r.url().split("/").slice(-2).join("/")} ${(bytes / 1024).toFixed(0)} KB`);
      }
      console.log(`${name}: ${(total / 1024).toFixed(0)} KB of JavaScript (gzipped): ${sizes.join(", ")}`);
      expect(total / 1024, sizes.join("\n")).toBeLessThanOrEqual(BUDGET_KB);
      if (name === "data" || name === "replay") expect(scripts.some(r => /plot|\/d3@/.test(r.url())), "no chart library on this page").toBe(false);
      // Never the full libraries from the CDN, and no script from any other server.
      expect(scripts.filter(r => /\/d3@|plot\.umd/.test(r.url())).map(r => r.url())).toEqual([]);
      expect(scripts.filter(r => new URL(r.url()).origin !== new URL(baseURL).origin).map(r => r.url()), "scripts from another server").toEqual([]);
      // No icon font: the one icon on the page is drawn inline.
      expect(fonts.filter(u => /bootstrap-icons/.test(u))).toEqual([]);
      if (process.env.UPDATE_BUDGET) {
        const now = JSON.parse(fs.readFileSync(file, "utf8"));
        now.pages[name] = total;
        now.pages = Object.fromEntries(Object.entries(now.pages).sort());
        fs.writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
        return;
      }
      expect(recorded.pages[name], `no recorded figure for ${name}`).toBeGreaterThan(0);
      expect(total, `${name} grew past its recorded figure of ${recorded.pages[name]} bytes:\n${sizes.join("\n")}`).toBeLessThanOrEqual(recorded.pages[name] + ROOM);
    });
  }
});

test.describe("what this data can and can't tell you", () => {
  test("fills every figure from the published files and lists the corrections", async ({page}) => {
    await open(page, "limits");
    const main = page.locator("main");
    await expect(main).toContainText("we timed 88.9% of the departures at timepoints");
    // The three ranges of "How sure are we?", from ontime/headline.json.
    const sure = page.locator("#how-sure");
    await expect(sure).toBeVisible();
    await expect(sure.locator(".limits-list > li")).toHaveCount(3);
    await expect(main).toContainText("with a 95% range of 65.2%–71.7%");
    // The range resamples trips, not days, and says what it leaves out.
    await expect(main).toContainText("The trips we timed are a sample");
    // Before periods/0.6.0 the grouped ranges are not in the file: a plain sentence.
    await expect(sure.locator(".limits-list")).toContainText("Trips that run late together make the true range somewhat wider.");
    // The assumptions under every time, and how far the field check reaches.
    await expect(main).toContainText("tracker clocks are right, and so are their GPS positions");
    await expect(main).toContainText("So far that covers one route, route 60: 5 moments on 1 day.");
    // Canceled trips and the two alert feeds.
    await expect(page.locator("#canceled")).toContainText("its alerts channel has been empty since collection began");
    await expect(main.locator('a[href$="quality.html#rider-alerts"]')).toBeVisible();
    await expect(main).toContainText("Weighted for them, about 67.9% of all scheduled departures left on time");
    await expect(main).toContainText("between 60.8% and 72.0% of the 3,929 scheduled departures left on time");
    await expect(main.locator(".reason-bars li")).toHaveCount(5);
    await expect(main).toContainText("ran two or more routes");
    // The printed timetable check, from build.json (timepoints/printed-check.json).
    await expect(main).toContainText("We copied 3,665 of those times from the guides for the timetable that took effect on September 27, 2026");
    await expect(main).toContainText("which makes 4,638 comparisons. Of those, 96.8% matched to the minute and 99.2% came within a minute: 115 were a minute apart and 35 differed by more.");
    await expect(page.locator("#printed-times a", {hasText: "timepoints/printed-check.json"})).toBeVisible();
    // The visible text: the hidden source of each cell also holds the words.
    expect(await main.innerText()).not.toContain("not yet known");
    await expect(page.locator(".corrections table")).toContainText("events/0.5.0");
    // A short brief: one heading, no changelog dates in the explanations.
    await expect(page.locator("h1")).toHaveText("Limits & corrections");
    expect(await page.locator("main").innerText()).not.toMatch(/\bSince November \d+, 2026\b/);
    // The corrections list does not point at the page it is shown on.
    await expect(page.locator(".corrections")).not.toContainText("shows this list");
  });

  test("says how much wider the range is when trips move together", async ({page, problems}) => {
    await useScenario(page, "grouped-ranges");
    await open(page, "limits");
    await expectClean(page, problems);
    const list = page.locator("#how-sure .limits-list");
    await expect(list).toContainText("with a 95% range of 65.2%–71.7%");
    await expect(list).toContainText("Allowing for that makes the range about twice as wide: 62.0%–75.0% when we resample each bus's trips on a day together, and 63.0%–74.0% when we resample whole days, with weekdays and weekends kept apart.");
    await expect(list).not.toContainText("somewhat wider");
  });

  test("sets the sources of error side by side, never added", async ({page, problems}) => {
    await useScenario(page, "error-budget");
    await open(page, "limits");
    await expectClean(page, problems);
    const budget = page.locator("#budget");
    await expect(budget).toContainText("The rows are not added together");
    await expect(budget).toContainText("Timed departures that left on time: 74.2%.");
    const rows = budget.locator(".budget-table tbody tr");
    await expect(rows).toHaveCount(7);
    const cells = async i => (await rows.nth(i).locator("th, td").allInnerTexts()).map(t => t.trim());
    expect(await cells(0)).toEqual(["Chance", "Which trips ran", "72.4%–76.1%", "Nov 19–Dec 8"]);
    expect(await cells(1)).toEqual(["Untimed departures", "No time recorded", "68.1%–76.3% of scheduled", "Nov 19–Dec 8"]);
    expect(await cells(3)).toEqual(["Our timing rules", "9 rule settings", "73.7%–74.4%", "Nov 19–Dec 8"]);
    expect(await cells(4)).toEqual(["Island Transit's rule", "Arrivals, three readings", "69.6%–75.9%", "Nov 19–Dec 8"]);
    expect(await cells(5)).toEqual(["Coverage", "Trips never seen", "167 of 5,251 trips", "Nov 19–Dec 8"]);
    expect(await cells(6)).toEqual(["Processing", "Days rebuilt from raw", "3 days, all identical", "Dec 6"]);
    await expect(budget).toContainText("If every tracker's clock were 15 seconds off, the share would move to 72.6%–75.6%.");
    await expect(budget).toContainText("773 on-request departures are excluded and reported separately. The feed marked no trip as canceled.");
    // Every cell of the table is short: a label, not a sentence.
    for (const text of await budget.locator(".budget-table td").allInnerTexts()) {
      expect(text.trim().split(/\s+/).length, text).toBeLessThanOrEqual(5);
    }
  });

  test("says when the error budget is not published yet", async ({page, problems}) => {
    await open(page, "limits");
    await expectClean(page, problems);
    await expect(page.locator("#budget .empty")).toHaveText("This table appears once the nightly run has written it.");
    await expect(page.locator("#budget table")).toHaveCount(0);
  });

  test("says so when the printed timetable check is not published yet", async ({page, problems}) => {
    await useScenario(page, "before-printed");
    await open(page, "limits");
    await expectClean(page, problems);
    await expect(page.locator("main")).toContainText("That comparison has not been published yet.");
  });

  test("is linked from the home page headline", async ({page}) => {
    await open(page, "index");
    await expect(page.locator(".slot-detail a", {hasText: "Limits"})).toHaveAttribute("href", "limits.html");
  });
});

test.describe("stops and trips", () => {
  test("a stop opened by its address shows its departures and one trip stop by stop", async ({page}) => {
    await open(page, "stops", {hash: "#178409"});
    await expect(page.locator("#stop-pick")).toHaveValue("178409");
    await expect(page.locator("main")).toContainText("Clinton Ferry Terminal");
    await expect(page.locator("main")).toContainText("timed departures were on time");
    const trip = page.locator("table", {has: page.locator("caption", {hasText: /^Trip \d+ on /})});
    await expect(trip).toBeVisible();
    await expect(trip).toContainText("(timepoint)");
    // Neon's review (December 2): every stop by name, the column read from
    // the left, and times on a 12-hour clock.
    const firstCells = trip.locator("tbody tr td:first-child, tbody tr th:first-child");
    const texts = await firstCells.allTextContents();
    expect(texts.length).toBeGreaterThan(2);
    expect(texts.filter(t => /^\d+\. (stop )?\d{5,}/.test(t)), "stops shown by number").toEqual([]);
    expect(await firstCells.first().evaluate(n => getComputedStyle(n).textAlign)).toMatch(/left|start/);
    await expect(trip.locator("tbody")).toContainText(/\d{1,2}:\d{2} (AM|PM)/);
    await expect(trip.locator("tbody")).not.toContainText(/\b(1[3-9]|2[0-3]):\d{2}\b/);
  });
});

test.describe("replay a day", () => {
  test("moving the clock shows the buses out at that time, and Play moves it on", async ({page}) => {
    await open(page, "replay", {hash: "#2026-11-20"});
    await expect(page.locator("#day-pick")).toHaveValue("2026-11-20");
    const clock = page.locator("#replay-clock");
    await clock.evaluate(el => { el.value = 32400; el.dispatchEvent(new Event("input", {bubbles: true})); });
    await expect(page.locator(".replay-time")).toHaveText("9:00 AM");
    await expect(page.locator(".replay-summary")).toContainText(/At 9:00 AM on November 20, 2026, we saw \d+ buses: \d+ on time/);
    await expect(page.locator(".bus-marker").first()).toBeAttached();
    expect(await page.locator(".bus-marker").count()).toBeGreaterThan(3);
    const table = page.locator("table", {has: page.locator("caption", {hasText: "Buses at 9:00 AM"})});
    await expect(table).toBeVisible();
    await expect(table.locator("tbody tr").first()).toContainText(/Route/);
    await page.locator(".replay-play").click();
    await expect(page.locator(".replay-play")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".replay-time")).not.toHaveText("9:00 AM");
    await page.locator(".replay-play").click();
    await expect(page.locator(".replay-play")).toHaveText("Play");
  });

  test("bus and trip names from the feed show as text, never as markup (DUE-40)", async ({page}) => {
    await useScenario(page, "hostile-names");
    await open(page, "replay", {hash: "#2026-11-20"});
    const clock = page.locator("#replay-clock");
    await clock.evaluate(el => { el.value = 32400; el.dispatchEvent(new Event("input", {bubbles: true})); });
    const marker = page.locator(".bus-marker").first();
    await expect(marker).toBeAttached();
    await marker.focus();
    await marker.hover({force: true});
    const tip = page.locator(".leaflet-tooltip.map-tip").first();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('<img src=x onerror="window.__xss=1">');
    expect(await page.locator(".leaflet-tooltip img, .leaflet-tooltip .injected, main .injected").count()).toBe(0);
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  });
});

test.describe("statistics", () => {
  test("the headline gives its range in the fold, and predictions are drawn by minutes ahead", async ({page}) => {
    await open(page, "index");
    await openBehind(page);
    await page.locator("details.sure > summary").click();
    await expect(page.locator("details.sure")).toContainText("95% range 65%–72%");
    await open(page, "predictions");
    // November 19 and 20: 3 to 5 minutes ahead, 1,327 of 6,389 within a minute (95% range 20%–21%).
    const tiles = page.locator(".slot-stats .stat");
    await expect(tiles.first()).toContainText("21%");
    await expect(tiles.first()).toContainText("95% range 20%–21%");
    // "App time too late", never "the bus left early": the bus was early by the timetable in only 6% of these.
    await expect(tiles.nth(1)).toContainText("App time too late");
    await expect(tiles.nth(1)).toContainText("early by the timetable in only 6% of these");
    await expect(page.locator("main")).not.toContainText("Bus left before");
    const fig = page.locator("figure", {hasText: "Minutes the bus left after the predicted time"});
    await expect(fig).toBeVisible();
    await expect(fig).toContainText(/1–2 min ahead, the median bus left \d\.\d minutes after the predicted time/);
    expect(await fig.locator("svg circle").count()).toBe(6);
    // DUE-54: the 95% range whiskers are drawn (an undefined color token computes to no stroke).
    const ranges = page.locator("figure", {hasText: "Share of predictions closer than the scheduled time"}).locator("g[stroke^='var(--'] line");
    expect(await ranges.count()).toBeGreaterThan(1);
    for (const stroke of await ranges.evaluateAll(ls => ls.map(l => getComputedStyle(l).stroke))) {
      expect(stroke).not.toBe("none");
    }
  });
});

test.describe("the Compare page", () => {
  test("explains the one rule between the home page and the comparisons", async ({page}) => {
    await open(page, "compare", {hash: "#agencies"});
    const block = page.locator(".one-rule");
    await expect(block).toContainText("68% Home page rule: an early arrival at the end of a trip counts as on time.");
    await expect(block).toContainText("64.3% Comparison rule: an early arrival at the end of a trip counts as early, as most agencies count it.");
    await expect(page.locator("main")).toContainText("They differ by exactly 143 arrivals: buses that reached the last stop of their trip more than a minute early.");
  });

  test("shows how big each peer's pooled sample is", async ({page}) => {
    await open(page, "compare", {hash: "#agencies"});
    const table = page.locator("table", {has: page.locator("caption", {hasText: "The samples of each agency"})});
    const row = table.locator("tr", {hasText: "Skagit Transit"});
    await expect(row).toContainText("December 1, 2026, December 3, 2026");
    await expect(row).toContainText("Tuesdays and Thursdays, 11 AM to 2 PM");
    // Every sample in the plan: no note under the table.
    await expect(page.locator(".off-plan")).toHaveCount(0);
    for (const cell of ["2", "163", "441", "100%"]) await expect(row.locator("td", {hasText: new RegExp(`^${cell}$`)})).toHaveCount(1);
    // The chart pools each agency beside Island Transit over the same hours.
    await expect(page.locator("#same-way")).toContainText("the day after Thanksgiving Day");
    const pair = page.locator(".pair", {hasText: "Skagit Transit"});
    await expect(pair).toContainText(/Skagit Transit\s*69\.2%\s*Island Transit\s*67\.[01]%/);
    await expect(pair).toContainText("95% range 67.6%–70.8%");
  });

  test("hides an agency with no figure and waits for the first pooled sample", async ({page}) => {
    await useScenario(page, "compare-before-samples");
    await open(page, "compare", {hash: "#agencies"});
    const main = page.locator("main");
    await expect(main).toContainText("No sample is pooled yet. The first samples are taken on the next Tuesday or Thursday.");
    await expect(main).toContainText("We excluded 6 samples taken on or next to a holiday");
    await expect(main).not.toContainText("Nothing Found Transit");
    await expect(page.locator("tr", {hasText: "Intercity Transit"})).toContainText("on schedule to 5 min late, departures at published timepoints");
    await expect(page.locator("tr", {hasText: "Intercity Transit"})).not.toContainText("0 min early");
  });
});

test.describe("copy of December 3", () => {
  test("the late list is headed by what it shows", async ({page}) => {
    await open(page, "index");
    await expect(page.locator("#running-late")).toContainText("Clearly below the system average");
  });

  test("Data quality says what its checks cover and lists them in order", async ({page}) => {
    await open(page, "quality");
    await expect(page.locator("h1")).toHaveText("Data quality");
    const banner = page.locator(".health-banner");
    await expect(banner).toContainText("Consistency checks passed: 13 of 13.");
    await expect(banner).toContainText("not the feed's accuracy");
    const tiles = page.locator(".check-tiles li");
    await expect(tiles.first()).toHaveAttribute("title", "Rule I1");
    await expect(page.locator(".check-tiles")).not.toContainText("Rule I");
    const titles = await tiles.evaluateAll(els => els.map(e => e.title));
    const nums = titles.filter(t => /^Rule I\d+$/.test(t)).map(t => +t.slice(6));
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    // Each section of the details names the kind of error that it measures.
    await expect(page.locator("summary", {hasText: "Arrival predictions"}).locator(".tse")).toHaveText("Measurement error");
  });

  test("the Download page lists each summary file once and the license once", async ({page}) => {
    await open(page, "data");
    await expect(page.locator("h1")).toHaveText("Download data");
    // One short quick-start line instead of a second list of the catalog's files.
    await expect(page.getByRole("heading", {name: "Start here"})).toHaveCount(0);
    await expect(page.locator(".quick-start a", {hasText: "ontime/daily.csv"})).toHaveCount(1);
    await expect(page.getByRole("heading", {name: "License and citation"})).toHaveCount(1);
    await expect(page.getByRole("heading", {name: "Using and citing the data"})).toHaveCount(0);
  });

  test("the Glossary defines a term without repeating its name", async ({page}) => {
    await open(page, "glossary");
    await expect(page.locator("h1")).toHaveText("Glossary");
    const trip = page.locator(".glossary dt", {hasText: /^Trip$/});
    await expect(trip.locator("xpath=following-sibling::dd[1]")).toHaveText("One scheduled run of a bus along a route, from its first stop to its last.");
    for (const term of ["Route shape", "On-time band", "95% range", "Relay", "Standby collector", "Consistency checks"]) {
      await expect(page.locator(".glossary dt", {hasText: term})).toHaveCount(1);
    }
  });

  test("a peer sample outside the planned window is explained under the samples", async ({page}) => {
    await useScenario(page, "off-plan-sample");
    await open(page, "compare", {hash: "#agencies"});
    const note = page.locator(".off-plan");
    await expect(note).toContainText("The sample of Wednesday, December 2, 2026 fell outside the planned Tuesday and Thursday midday window");
    await expect(note).toContainText("the same weekdays and hours as its samples");
  });

  test("the stop picker counts routes in words", async ({page}) => {
    await open(page, "stops", {hash: "#178409"});
    const option = page.locator('#stop-pick option[value="178409"]');
    await expect(option).toHaveText(/^Clinton Ferry Terminal \(\d+ routes?\)$/);
    await expect(page.locator("#stop-pick")).not.toContainText("(routes");
    await expect(page.locator(".stop-line")).toContainText(/ timed · Median: /);
    await expect(page.locator(".stop-summary")).toContainText("Served by routes 1, 60 and 58.");
    // The split bar under it gives early and late; the line does not repeat them.
    await expect(page.locator(".stop-line")).not.toContainText("early");
  });

  test("a replay day with no service says so in the picker", async ({page}) => {
    await useScenario(page, "replay-holiday");
    await open(page, "replay", {hash: "#2026-11-20"});
    await expect(page.locator('#day-pick option[value="2026-11-20"]')).toHaveText("November 20, 2026 (no service)");
  });

  test("Trends shows the wait for a comparison only for the last 28 days of all service", async ({page}) => {
    await open(page, "ontime");
    const card = page.locator(".three-cards .mini-card").first();
    await expect(card).toContainText("A comparison with the previous period starts after 42 service days (28, plus 14 before them). So far: 2.");
    await page.locator("#over-time > summary").click();
    await page.getByRole("button", {name: "Weekdays only"}).click();
    await expect(card).not.toContainText("A comparison with the previous period");
  });

  test("the prediction table follows the route picker, and the address keeps the route", async ({page}) => {
    await open(page, "quality");
    await page.locator("summary", {hasText: "Arrival predictions"}).click();
    await expect(page.locator("details", {hasText: "Arrival predictions"}).locator("a[href$='predictions.html']")).toBeVisible();
    await open(page, "predictions");
    await page.locator("#prediction-route").selectOption({label: "Route 60"});
    const table = page.locator("table", {has: page.locator("caption", {hasText: "Predictions by minutes ahead: Route 60"})});
    // Route 60, 3 to 5 minutes ahead: 151 of 1,018 within a minute, 229 app times too late, 777 closer, 59 the same.
    const row = table.locator("tbody tr", {hasText: "3–5 min"});
    await expect(row).toContainText("1,018");
    await expect(row).toContainText("15%");
    await expect(row).toContainText("22%");
    await expect(row).toContainText("76%");
    await expect(row).toContainText("6%");
    await expect(page).toHaveURL(/predictions\.html#7922$/);
    await page.locator("#prediction-stop").selectOption({index: 1});
    await expect(page.locator("caption", {hasText: "all routes"})).toBeVisible();
  });

  test("the predictions page says when no day is scored, and survives a missing file", async ({page}) => {
    await useScenario(page, "no-predictions-yet");
    await open(page, "predictions");
    await expect(page.locator(".slot-stats")).toContainText("No day has been processed yet.");
    await page.unrouteAll();
    await useScenario(page, "before-predictions");
    await open(page, "predictions");
    await expect(page.locator(".slot-stats")).toContainText("The prediction figures can't be shown right now.");
  });

  test("the predictions page lists the trips predicted but never seen", async ({page}) => {
    await open(page, "predictions");
    const table = page.locator("table", {has: page.locator("caption", {hasText: "Trips predicted but never seen"})});
    await expect(table.locator("tbody tr")).toHaveCount(3);
    await expect(table.locator("tbody tr").first()).toContainText("Route 60");
    await expect(table.locator("tbody tr").first()).toContainText("4:20 PM");
    await expect(page.locator("main")).toContainText("3 of 472 scheduled trips with predictions were never seen");
  });
});

test.describe("the compare tabs", () => {
  test("open on our routes, and on the other agencies from their address", async ({page, problems}) => {
    await open(page, "compare");
    await expect(page.getByRole("tab", {name: "Our routes"})).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#panel-routes")).toBeVisible();
    await expect(page.locator("#panel-agencies")).toBeHidden();
    await expect(page.getByRole("region", {name: "Every route, ranked by its share on time"})).toBeVisible();
    await expect(page.locator("#panel-routes figure svg[aria-description]").first()).toHaveAttribute("aria-description", /Route 60: \d+% on time/);
    await open(page, "compare", {hash: "#agencies"});
    await expect(page.getByRole("tab", {name: "Other agencies"})).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#panel-agencies")).toBeVisible();
    await expect(page.locator("#panel-routes")).toBeHidden();
    await expectClean(page, problems);
  });

  test("switch with a click or the arrow keys, and say so in the address", async ({page}, info) => {
    desktopOnly({}, info);
    await open(page, "compare");
    await page.getByRole("tab", {name: "Other agencies"}).click();
    await expect(page).toHaveURL(/compare\.html#agencies$/);
    await expect(page.locator("#panel-agencies")).toBeVisible();
    await page.getByRole("tab", {name: "Other agencies"}).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("tab", {name: "Two routes"})).toBeFocused();
    await expect(page.locator("#panel-two")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("tab", {name: "Our routes"})).toBeFocused();
    await expect(page.locator("#panel-routes")).toBeVisible();
  });
});

test.describe("the footer", () => {
  test("says how many checks of the publishing gate the figures passed, and when", async ({page}) => {
    await open(page, "index");
    const gate = page.locator("#data-through a");
    await expect(gate).toHaveText("Passed 13 data consistency checks on November 21, 2026");
    await gate.click();
    await expect(page).toHaveURL(/limits\.html#gate$/);
    await expect(page.locator("#gate")).toBeVisible();
    await expect(page.locator("main")).toContainText(
      "Last independent rebuild: 2 days (November 19, 2026, November 20, 2026) rebuilt from raw on November 22, 2026, every file identical.");
  });
});

test.describe("telling us about a problem", () => {
  test("the footer links to the forms, and Limits says a GitHub account is needed", async ({page}) => {
    await open(page, "routes");
    const tell = page.locator("footer a", {hasText: "Report an issue"});
    await expect(tell).toHaveAttribute("href", "https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data/issues/new/choose");
    await open(page, "limits", {hash: "#feedback"});
    await expect(page.locator("#feedback")).toContainText("needs a free GitHub account");
    expect(await page.locator("main").innerText()).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
  });
});

test.describe("finding a route or a stop from the home page", () => {
  test("is a combobox that lists routes and stops and goes to the one picked", async ({page, problems}) => {
    await open(page, "index");
    const box = page.getByRole("combobox", {name: "Find a route or a stop"});
    await expect(box).toBeEnabled();
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await box.fill("60");
    await expect(box).toHaveAttribute("aria-expanded", "true");
    const list = page.getByRole("listbox", {name: "Routes and stops"});
    await expect(list.getByRole("option").first()).toContainText("Route 60");
    await expect(page.locator(".jump-status")).toContainText("Use the arrow keys");
    await box.press("Enter");
    await expect(page).toHaveURL(/routes\.html#60$/);
    await expect(page.locator("#route-select")).toHaveValue("7922");
    await expectClean(page, problems);
  });

  test("works from the keyboard alone: arrows, Enter and Escape", async ({page}) => {
    await open(page, "index");
    const box = page.getByRole("combobox", {name: "Find a route or a stop"});
    await expect(box).toBeEnabled();
    await box.focus();
    await page.keyboard.type("clinton f");
    const options = page.getByRole("option");
    await expect(options.first()).toContainText("Clinton Ferry Terminal");
    await page.keyboard.press("Escape");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await expect(box).toHaveValue("clinton f");
    await page.keyboard.press("ArrowDown");
    await expect(box).toHaveAttribute("aria-expanded", "true");
    const first = options.first();
    await expect(first).toHaveAttribute("aria-selected", "true");
    await expect(box).toHaveAttribute("aria-activedescendant", await first.getAttribute("id"));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/stops\.html#178409$/);
    await expect(page.locator("#stop-pick")).toHaveValue("178409");
  });

  test("a second Escape clears the box, and a stop is found by part of its name", async ({page}) => {
    await open(page, "index");
    const box = page.getByRole("combobox", {name: "Find a route or a stop"});
    await expect(box).toBeEnabled();
    await box.fill("coupeville ferry");
    await expect(page.getByRole("option", {name: /Engle Rd at Coupeville Ferry Terminal/})).toHaveCount(1);
    await box.press("Escape");
    await box.press("Escape");
    await expect(box).toHaveValue("");
    await box.fill("zzzz");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".jump-status")).toHaveText("No route or stop matches.");
  });

  test("the Stops page follows its address when only the part after # changes", async ({page}) => {
    await open(page, "stops", {hash: "#178409"});
    await expect(page.locator("#stop-pick")).toHaveValue("178409");
    await page.evaluate(() => { location.hash = "#178134"; });
    await expect(page.locator("#stop-pick")).toHaveValue("178134");
    await expect(page.locator(".ferry-callout")).toContainText("Port Townsend/Coupeville ferry");
  });
});

test.describe("highlights on the home page", () => {
  test("names what ran clearly worse, with its range, and how they are picked", async ({page}) => {
    await open(page, "index");
    const late = page.locator(".slot-late");
    await expect(late).toContainText("Of all the departures we timed over the 2 service days through November 20, 2026, 68% were on time. These ran clearly worse:");
    const items = late.locator(".late-list li");
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toContainText("Route 60");
    await expect(items.nth(0)).toContainText(/43% on time · 95% range \d+%–\d+% · [\d,]+ timed/);
    await expect(items.nth(0).locator("a")).toHaveAttribute("href", "routes.html#60");
    await expect(items.nth(2)).toContainText("Buses due 3 to 6 PM");
    await expect(late.locator("a", {hasText: "How we pick these"})).toHaveAttribute("href", "methods.html#running-late-and-the-ferry-terminals");
  });

  test("says so when nothing ran clearly worse", async ({page}) => {
    await useScenario(page, "nothing-late");
    await open(page, "index");
    await expect(page.locator(".slot-late")).toContainText("No route and no time of day ran clearly worse than that.");
    await expect(page.locator(".slot-late .late-list")).toHaveCount(0);
  });

  test("pages still run, and the jump box still works, before the highlights are published", async ({page, problems}) => {
    await useScenario(page, "before-highlights");
    for (const name of ["index", "routes", "stops"]) {
      await open(page, name);
      await expectClean(page, problems.filter(p => !/Failed to load resource.*404/.test(p)));
    }
    await open(page, "index");
    await expect(page.locator(".slot-late")).toContainText("This list can't be shown right now.");
    await expect(page.locator(".slot-detail .since")).toHaveCount(0);
    const box = page.getByRole("combobox", {name: "Find a route or a stop"});
    await box.fill("58");
    await expect(page.getByRole("option").first()).toContainText("Route 58");
  });

  test("says how long we have been tracking", async ({page}) => {
    await open(page, "index");
    await expect(page.locator(".slot-detail .since")).toHaveText(
      "Updated nightly. Tracking since November 19, 2026. 3,492 departures timed so far.");
  });
});

test.describe("ferries", () => {
  test("routes that stop at a ferry terminal carry a tag", async ({page}) => {
    await open(page, "index");
    const links = page.locator(".route-links");
    for (const n of ["1", "58", "60", "6"]) {
      const a = links.getByRole("link", {name: new RegExp(`^Route ${n}:`)});
      await expect(a).toHaveAccessibleName(/Stops at the (Clinton|Coupeville) ferry terminal$/);
      await expect(a.locator(".ferry-tag")).toHaveCount(1);
    }
    await expect(links.getByRole("link", {name: /^Route 10:/}).locator(".ferry-tag")).toHaveCount(0);
    await open(page, "routes", {hash: "#58"});
    const title = page.locator(".route-title");
    await expect(title.locator(".ferry-tag")).toContainText("Ferry");
    await expect(page.locator("#route-detail")).toContainText("Serves Clinton Ferry Terminal (Mukilteo/Clinton ferry).");
  });

  test("a terminal's stop page says how its buses are timed", async ({page}) => {
    await open(page, "stops", {hash: "#178409"});
    const note = page.locator(".ferry-callout");
    await expect(note).toContainText("Ferry terminal for the Mukilteo/Clinton ferry.");
    await expect(note).toContainText("A trip that ends here is timed as it arrives, and an early arrival counts as on time. Every other trip is timed as it leaves.");
    await expect(note).toContainText("not against ferry sailings");
    // The share on time is in the stop's summary below it, not repeated.
    await expect(note).not.toContainText("% were on time");
    // Picked from the directory, which works at every width (the picker
    // beside it is not shown on a desk).
    await page.locator('.dir-row[data-stop="178376"] a').click();
    await expect(page.locator("#stop-pick")).toHaveValue("178376");
    await expect(page.locator(".ferry-callout")).toHaveCount(0);
  });
});

test.describe("numbers beside a band", () => {
  test("a share just under a band edge never rounds up to it", async ({page}) => {
    // Neon's review (December 2): route 6 at 79.6% read "80%" beside the
    // 60 to 79% triangle. Option A: one more digit, rounded down.
    await open(page, "index");
    const got = await page.evaluate(async () => {
      const {pct, band} = await import("./lib.js");
      return [0.796, 0.79996, 0.8, 0.5996, 0.6, 0.75, 0.594].map(x => [pct(x), band(x, 100).key]);
    });
    expect(got).toEqual([
      ["79.6%", "warning"], ["79.9%", "warning"], ["80%", "good"],
      ["59.9%", "critical"], ["60%", "warning"], ["75%", "warning"], ["59%", "critical"],
    ]);
  });
});

test.describe("the Explore page", () => {
  // The engine (about 36 MB) loads only on Run: a visit downloads none of it.
  test("nothing of the query engine or the table loads before Run", async ({page, problems}) => {
    const asked = [];
    page.on("request", r => asked.push(new URL(r.url()).pathname));
    await open(page, "explore");
    await expect(page.locator("#explore-question option")).toHaveCount(8);
    expect(asked.filter(p => /duckdb|data\/explore\/departures/.test(p))).toEqual([]);
    await expectClean(page, problems);
  });

  test("every set question runs and shows a table and its chart", async ({page, problems}, info) => {
    desktopOnly({}, info);
    test.setTimeout(120_000);
    await open(page, "explore");
    const presets = (await (await page.request.get(new URL("explore-presets.json", page.url()).href)).json()).presets;
    expect(presets.map(p => p.id)).toHaveLength(8);
    for (const p of presets) {
      await page.locator("#explore-question").selectOption(p.id);
      await expect(page.locator(".explore-title")).toHaveText(p.title);
      await page.locator(".explore-run").click();
      await expect(page.locator(".explore-status")).toContainText(/\d+ rows? in/, {timeout: 60_000});
      await expect(page.locator(".explore-answer table tbody tr").first(), p.id).toBeVisible();
      await expect(page.locator(".explore-answer svg").first(), `${p.id}: no chart`).toBeVisible();
      await expect(page.locator(".explore-error")).toHaveCount(0);
    }
    // Only this site was asked: the engine, its worker, the table and the
    // two daily tables, never an extension server.
    await expectClean(page, problems);
  });

  test("a broken query shows the engine's message, and Reset brings back the question", async ({page, problems}, info) => {
    desktopOnly({}, info);
    test.setTimeout(90_000);
    await open(page, "explore");
    await page.locator(".explore-query > summary").click();
    const box = page.locator("#explore-sql");
    const original = await box.inputValue();
    await box.fill("SELEC hour FROM departures");
    await page.locator(".explore-run").click();
    await expect(page.locator(".explore-error")).toContainText(/The query has an error\. .*(syntax|Parser)/i, {timeout: 60_000});
    await expect(page.locator(".explore-answer table")).toHaveCount(0);
    await page.locator(".explore-reset").click();
    await expect(box).toHaveValue(original);
    await expect(page.locator(".explore-error")).toHaveCount(0);
    // A query for a table that is not there names it, and the page goes on.
    await box.fill("SELECT * FROM no_such_table");
    await page.locator(".explore-run").click();
    await expect(page.locator(".explore-error")).toContainText("no_such_table");
    // The engine refuses to fetch extensions (they would come from another server).
    await box.fill("SELECT * FROM read_parquet('x.parquet')");
    await page.locator(".explore-run").click();
    await expect(page.locator(".explore-error")).toBeVisible();
    await expectClean(page, problems);
  });

  test("a chart is drawn only when each bar has its own label", async ({page}) => {
    await open(page, "explore");
    const got = await page.evaluate(async () => {
      const {chartFor} = await import("./explore.js");
      const {Plot} = await import("./vendor/plot-0.6.11/plot.js");
      const spec = {mark: "barX", x: "n", y: "trip"};
      const one = [{trip: "Route 60, 14:20", n: 90}, {trip: "Route 60, 14:50", n: 80}];
      const two = [{trip: "Route 60, 14:20", n: 90}, {trip: "Route 60, 14:20", n: 80}];
      return [chartFor(Plot, spec, one, ["trip", "n"]) != null, chartFor(Plot, spec, two, ["trip", "n"]) != null,
              chartFor(Plot, {...spec, sum: true}, two, ["trip", "n"]) != null,
              chartFor(Plot, spec, one, ["trip"]) != null];
    });
    expect(got).toEqual([true, false, true, false]);
  });

  test("the pickers write their choice into the query", async ({page, problems}) => {
    await open(page, "explore");
    await page.locator("#explore-question").selectOption("route-minutes");
    await expect(page.locator("#explore-route")).toBeVisible();
    await expect(page.locator("#explore-stop")).toBeHidden();
    const route = await page.locator("#explore-route option").nth(1).getAttribute("value");
    await page.locator("#explore-route").selectOption(route);
    await expect(page.locator("#explore-sql")).toHaveValue(new RegExp(`route = '${route}'`));
    await page.locator("#explore-question").selectOption("stop-by-hour");
    const stop = await page.locator("#explore-stop option").nth(2).getAttribute("value");
    await page.locator("#explore-stop").selectOption(stop);
    await expect(page.locator("#explore-sql")).toHaveValue(new RegExp(`stop_id = '${stop}'`));
    await expectClean(page, problems);
  });
});

// DUE-64 (December 16, 2026): the Explore page's states.
test.describe("the Explore page's states", () => {
  test("a picker never overwrites a query the reader edited", async ({page, problems}) => {
    await open(page, "explore");
    await page.locator("#explore-question").selectOption("route-minutes");
    await page.locator(".explore-query > summary").click();
    const box = page.locator("#explore-sql");
    await box.fill("SELECT count(*) AS n FROM departures");
    const route = await page.locator("#explore-route option").nth(1).getAttribute("value");
    await page.locator("#explore-route").selectOption(route);
    await expect(box).toHaveValue("SELECT count(*) AS n FROM departures");
    await expect(page.locator(".explore-notice")).toContainText("Your edits to the query were kept.");
    await page.locator(".explore-notice button", {hasText: "Use the new query"}).click();
    await expect(box).toHaveValue(new RegExp(`route = '${route}'`));
    await expect(page.locator(".explore-notice")).toBeHidden();
    await expectClean(page, problems);
  });

  test("an answer for an earlier query is marked, and no rows is an answer", async ({page, problems}, info) => {
    desktopOnly({}, info);
    test.setTimeout(90_000);
    await open(page, "explore");
    await page.locator("#explore-question").selectOption("route-minutes");
    await page.locator(".explore-run").click();
    const status = page.locator(".explore-status");
    await expect(status).toContainText(/\d+ rows? in/, {timeout: 60_000});
    await expect(page.locator(".explore-answer")).not.toHaveClass(/explore-stale/);
    await page.locator("#explore-route").selectOption({index: 2});
    await expect(page.locator(".explore-answer")).toHaveClass(/explore-stale/);
    await expect(status).toContainText("The answer below is for the earlier query.");
    await page.locator(".explore-query > summary").click();
    await page.locator("#explore-sql").fill("SELECT * FROM departures WHERE false");
    await page.locator(".explore-run").click();
    await expect(status).toContainText("0 rows in");
    await expect(page.locator(".explore-answer")).toContainText("No rows match this query.");
    await expect(page.locator(".explore-answer")).not.toContainText("can't be shown");
    await expect(page.locator(".explore-answer")).not.toHaveClass(/explore-stale/);
    await expect(page.locator(".explore-error")).toHaveCount(0);
    await expectClean(page, problems);
  });

  test("a table that fails to load says so, and Try again recovers", async ({page}, info) => {
    desktopOnly({}, info);
    test.setTimeout(90_000);
    await page.route("**/data/explore/departures-*.csv", route => route.abort());
    await open(page, "explore");
    await page.locator(".explore-run").click();
    const error = page.locator(".explore-error");
    await expect(error).toContainText("The query engine or its tables couldn't load.", {timeout: 60_000});
    await expect(error).not.toContainText("The query has an error");
    await page.unroute("**/data/explore/departures-*.csv");
    await error.locator("button", {hasText: "Try again"}).click();
    await expect(page.locator(".explore-status")).toContainText(/\d+ rows? in/, {timeout: 60_000});
    await expect(page.locator(".explore-error")).toHaveCount(0);
  });
});

// DUE-15 and DUE-18 (December 15, 2026): page text that the code had
// stopped matching. Each claim now follows the published value.
test.describe("page claims follow the published figures", () => {
  test("the change line names the real length of the period before", async ({page}) => {
    await useScenario(page, "page-claims");
    await open(page, "index");
    await expect(page.locator("main")).toContainText("2.3 points higher than the 21 service days before");
    await open(page, "ontime");
    await expect(page.locator("main")).toContainText("2.3 points higher than the 21 service days before");
    await expect(page.locator("main")).not.toContainText("than the 28 days before");
  });

  test("the home list says when more ran clearly worse than it shows", async ({page}) => {
    await useScenario(page, "page-claims");
    await open(page, "index");
    const late = page.locator(".slot-late");
    await expect(late).toContainText("5 routes and times of day ran clearly worse. These 3 ran worst:");
    await expect(late.locator(".late-list li")).toHaveCount(3);
  });

  test("the route histogram says its end bars hold everything beyond", async ({page}) => {
    await open(page, "routes", {hash: "#60"});
    await expect(page.locator("main")).toContainText("The first holds every departure more than 4 minutes early, and the last every one 20 minutes late or later.");
  });

  test("Compare gives each reason a sample was excluded", async ({page}) => {
    await useScenario(page, "page-claims");
    await open(page, "compare", {hash: "#agencies"});
    const main = page.locator("main");
    await expect(main).toContainText("in which no departure was measured (December 8, 2026)");
    await expect(main).not.toContainText("next to a holiday (December 8, 2026, no departure measured)");
    await expect(main).toContainText("except at a trip's last stop, where an early arrival counts as on time");
  });

  test("the catalog puts every raw-archive table under Raw archive, with its real cadence", async ({page}) => {
    await useScenario(page, "page-claims");
    await open(page, "data");
    await page.locator(".chip", {hasText: "Raw archive"}).click();
    const shown = page.locator(".catalog-list .catalog-item:not([hidden])");
    await expect(shown).toHaveCount(5);
    for (const name of ["standby", "standby-fetch-log", "raw-agency-alerts"]) {
      await expect(shown.filter({has: page.locator("h3", {hasText: new RegExp(`^${name}$`)})})).toHaveCount(1);
    }
    await page.locator(".chip", {hasText: "All formats"}).click();
    const item = name => page.locator(".catalog-item", {has: page.locator("h3", {hasText: new RegExp(`^${name}$`)})});
    await expect(item("standby")).toContainText("One file for each day the standby filled a missed minute");
    await expect(item("timepoints")).toContainText("A new folder for each schedule version");
  });

  test("the quality page counts explained positions apart from unexplained ones", async ({page}) => {
    await open(page, "quality");
    const row = page.locator("tr", {hasText: "Positions between trips, explained"});
    const day = JSON.parse(await page.evaluate(async () => JSON.stringify(await (await fetch("data/quality/days/2026-11-20.json")).json())));
    const b = day.events.between_trips;
    const want = `${(100 * b.deadhead / b.position_reports).toFixed(1)}%`;
    await expect(row).toContainText(want);
  });
});

test.describe("failed loads (DUE-60)", () => {
  test("a file the server fails to send is said to be unloaded, with a way to try again", async ({page}) => {
    await useScenario(page, "server-error");
    await open(page, "quality");
    const main = page.locator("main");
    await expect(main.locator(".load-failed").first()).toContainText("couldn't load");
    await expect(main).not.toContainText("No day has been processed yet");
    const again = main.locator(".load-failed button.try-again").first();
    await expect(again).toBeVisible();
    // Trying again loads the page anew; once the server answers, the figures come back.
    await page.unrouteAll({behavior: "ignoreErrors"});
    await Promise.all([page.waitForEvent("load"), again.click()]);
    await expect(page.locator("main .load-failed")).toHaveCount(0);
  });

  test("Limits never says \"not yet known\" in mid-sentence", async ({page}) => {
    await useScenario(page, "no-headline");
    await open(page, "limits");
    const main = page.locator("main");
    await expect(main).toContainText("This figure is not available yet.");
    await expect(main).not.toContainText("not yet known");
    await expect(main).not.toContainText("Over the last  service days");
  });
});

// Sprint 11 (December 16, 2026): interactivity.
test.describe("Trends says which days each view covers (DUE-57)", () => {
  test("the buttons sit with the figures they change, and every view names its days", async ({page, problems}) => {
    await open(page, "ontime");
    for (const id of ["on-time-by-hour-and-day-of-the-week", "over-time", "routes-best-to-worst"]) await page.locator(`#${id} > summary`).click();
    const panel = page.getByRole("group", {name: "Daily summary"});
    await expect(panel).toContainText("These buttons choose the days counted in the three figures below and in the Day view of the chart.");
    await expect(panel.getByRole("button", {name: "Weekdays only"})).toBeVisible();
    await expect(panel.locator(".three-cards")).toBeVisible();
    // Day follows the buttons; the tag says which days.
    await page.locator('.period-switch [data-period="day"]').click();
    const chartTag = page.locator(".slot-chart .scope-tag");
    await expect(chartTag).toContainText("The last 28 service days");
    await expect(chartTag).toContainText("Follows the buttons above");
    await panel.getByRole("button", {name: "Weekdays only"}).click();
    await expect(chartTag).toContainText("The last 28 service days, weekdays only");
    // Hour, Week and Month keep their own days and say so.
    for (const p of ["hour", "week", "month"]) {
      await page.locator(`.period-switch [data-period="${p}"]`).click();
      await expect(chartTag, p).toContainText("Not changed by the buttons above");
    }
    await expect(page.locator(".trend-heat .scope-tag")).toContainText(/The last \d+ service days, through /);
    await expect(page.locator(".trend-routes .scope-tag")).toContainText("Not changed by the buttons above");
    await expectClean(page, problems);
  });

  test("days of a kind the range does not hold are said plainly, not as a failure (DUE-20)", async ({page}) => {
    await open(page, "ontime");
    await page.locator("#over-time > summary").click();
    await page.getByRole("button", {name: "Weekends only"}).click();
    await expect(page.locator(".slot-trend-cards")).toContainText("None of the days chosen is a weekend day.");
    await expect(page.locator(".slot-trend-cards")).not.toContainText("can't be shown");
  });
});

test.describe("Stops: routes and trips (DUE-55)", () => {
  test("a stop that several routes serve can show one route, and a trip opens from the table", async ({page, problems}) => {
    await open(page, "stops", {hash: "#178409"});
    const chips = page.getByRole("group", {name: "Show the departures of"});
    await expect(chips.getByRole("button", {name: "All routes"})).toHaveAttribute("aria-pressed", "true");
    await chips.getByRole("button", {name: "Route 60"}).click();
    await expect(chips.getByRole("button", {name: "Route 60"})).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".slot-chart figure")).toContainText("Route 60");
    // The trip picker lists Route 60 only, grouped by service day.
    const pick = page.locator("#trip-pick");
    expect(await pick.locator("optgroup").count()).toBeGreaterThan(0);
    const labels = await pick.locator("option").allTextContents();
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.filter(t => !t.includes("Route 60"))).toEqual([]);
    // Every departure, with its route; a trip number opens it above.
    await page.locator("details.more > summary", {hasText: "Every departure from this stop"}).click();
    const table = page.locator("table", {has: page.locator("caption", {hasText: "Departures from Clinton Ferry Terminal, Route 60"})});
    await expect(table).toBeVisible();
    const routeCells = await table.locator("tbody tr td:nth-child(3)").allTextContents();
    expect(new Set(routeCells)).toEqual(new Set(["Route 60"]));
    const button = table.locator("button.follow-trip").nth(1);
    const trip = await button.textContent();
    await button.click();
    await expect(pick).toHaveValue(new RegExp(`\\|${trip}$`));
    await expect(page.locator("table caption", {hasText: new RegExp(`^Trip ${trip} on `)})).toBeAttached();
    await expect(pick).toBeFocused();
    await expectClean(page, problems);
  });

  test("a dot on the stop's chart opens its trip", async ({page}, info) => {
    desktopOnly({}, info);
    await open(page, "stops", {hash: "#178409"});
    const svg = page.locator(".slot-chart svg.follow-dots").first();
    await expect(svg).toBeVisible();
    await svg.scrollIntoViewIfNeeded();
    const before = await page.locator("#trip-pick").inputValue();
    const dots = svg.locator("circle");
    const n = await dots.count();
    expect(n).toBeGreaterThan(2);
    const box = await dots.nth(Math.floor(n / 2)).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator(".slot-chart")).toContainText("Click to follow this trip");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator("#trip-pick")).not.toHaveValue(before);
    const [, trip] = (await page.locator("#trip-pick").inputValue()).split("|");
    await expect(page.locator("table caption", {hasText: new RegExp(`^Trip ${trip} on `)})).toBeAttached();
  });
});

test.describe("Replay keeps its table and its clock in step (DUE-58)", () => {
  test("the bus table is filled in place, keeping its sort, as the clock moves", async ({page, problems}) => {
    await open(page, "replay", {hash: "#2026-11-20"});
    const clock = page.locator("#replay-clock");
    await clock.evaluate(el => { el.value = 32400; el.dispatchEvent(new Event("input", {bubbles: true})); });
    const table = page.locator(".replay-list table");
    await expect(table.locator("caption")).toHaveText("Buses at 9:00 AM");
    await table.evaluate(el => { el.__kept = true; });
    const busHeader = table.locator("thead th").first();
    await busHeader.getByRole("button", {name: "Bus"}).click();
    await busHeader.getByRole("button", {name: "Bus"}).click();
    await expect(busHeader).toHaveAttribute("aria-sort", "descending");
    await clock.evaluate(el => { el.value = 36000; el.dispatchEvent(new Event("input", {bubbles: true})); });
    await expect(table.locator("caption")).toHaveText("Buses at 10:00 AM");
    expect(await table.evaluate(el => el.__kept === true), "the same table, not a new one").toBe(true);
    await expect(busHeader).toHaveAttribute("aria-sort", "descending");
    const ids = await table.locator("tbody tr > :first-child").allTextContents();
    expect(ids).toEqual([...ids].sort((a, b) => b.localeCompare(a, "en", {numeric: true})));
    await expectClean(page, problems);
  });

  test("Play moves in whole 20-second steps, and moving the slider pauses it", async ({page}) => {
    await open(page, "replay", {hash: "#2026-11-20"});
    const clock = page.locator("#replay-clock");
    await expect(clock).toBeEnabled();
    const lo = Number(await clock.getAttribute("min"));
    await page.locator(".replay-play").click();
    await expect(page.locator(".replay-play")).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(700);
    const value = Number(await clock.inputValue());
    expect((value - lo) % 20).toBe(0);
    await clock.evaluate(el => { el.value = 36000; el.dispatchEvent(new Event("input", {bubbles: true})); });
    await expect(page.locator(".replay-play")).toHaveText("Play");
    await expect(page.locator(".replay-play")).toHaveAttribute("aria-pressed", "false");
    await page.waitForTimeout(500);
    await expect(clock).toHaveValue("36000");
  });

  test("a day with no service says so, with a way to the nearest day", async ({page}) => {
    await useScenario(page, "replay-empty-day");
    await open(page, "replay", {hash: "#2026-11-20"});
    const note = page.locator(".replay-none");
    await expect(note).toContainText("No buses ran on November 20, 2026. Island Transit runs no service that day.");
    await expect(page.locator("#replay-clock")).toHaveCount(0);
    await expect(page.locator(".replay-list table")).toHaveCount(0);
    await note.getByRole("button", {name: "Show November 19, 2026"}).click();
    await expect(page.locator("#day-pick")).toHaveValue("2026-11-19");
    await expect(page).toHaveURL(/replay\.html#2026-11-19$/);
  });
});

test.describe("Explore in plain words (DUE-59)", () => {
  test("Run sits under the pickers, and the query is folded until asked for", async ({page, problems}) => {
    await open(page, "explore");
    await expect(page.locator(".explore-run")).toBeVisible();
    await expect(page.locator("#explore-sql")).toBeHidden();
    const order = await page.evaluate(() => {
      const run = document.querySelector(".explore-run"), query = document.querySelector(".explore-query");
      return Boolean(run.compareDocumentPosition(query) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(order, "Run comes before the query").toBe(true);
    await page.locator(".explore-query > summary").click();
    await expect(page.locator("#explore-sql")).toBeVisible();
    await expect(page.locator(".explore-reset")).toBeVisible();
    await expectClean(page, problems);
  });

  test("charts keep the query's order, name their lines in words and fit their labels", async ({page}) => {
    await open(page, "explore");
    const got = await page.evaluate(async () => {
      const {chartFor, resultColumns} = await import("./explore.js");
      const {Plot} = await import("./vendor/plot-0.6.11/plot.js");
      const wrap = node => { const d = document.createElement("div"); d.style.width = "600px"; document.body.append(d); d.append(node); return d; };
      const drawn = async d => { for (let i = 0; i < 50 && !d.querySelector("svg text"); i++) await new Promise(r => setTimeout(r, 50)); };
      const texts = d => [...d.querySelectorAll("svg text")].map(t => t.textContent);
      // Worst first, as the query ordered it.
      const hours = wrap(chartFor(Plot, {mark: "barY", x: "hour", y: "on_time_pct"},
        [{hour: 16, on_time_pct: 40}, {hour: 7, on_time_pct: 60}, {hour: 12, on_time_pct: 80}], ["hour", "on_time_pct"]));
      await drawn(hours);
      const ticks = texts(hours).filter(t => / [AP]M$/.test(t));
      // A line per column, named in words.
      const day = wrap(chartFor(Plot, {mark: "line", x: "service_date", y: ["on_time_pct", "timed_pct", "trips_seen_pct"]},
        [{service_date: "2026-11-19", on_time_pct: 70, timed_pct: 90, trips_seen_pct: 97},
         {service_date: "2026-11-20", on_time_pct: 72, timed_pct: 91, trips_seen_pct: 98}], ["service_date", "on_time_pct", "timed_pct", "trips_seen_pct"]));
      await drawn(day);
      // A long label is cut to the room beside its bar.
      const long = "Route 1, 05:35 from Coupeville Elementary School Park and Ride (saturday)";
      const bars = wrap(chartFor(Plot, {mark: "barX", x: "late_pct", y: "trip"},
        [{trip: long, late_pct: 50}, {trip: "Route 60, 14:20", late_pct: 30}], ["trip", "late_pct"]));
      await drawn(bars);
      const yTicks = texts(bars).filter(t => t.startsWith("Route"));
      const reasons = wrap(chartFor(Plot, {mark: "barX", x: "departures", y: "reason", sum: true},
        [{reason: "gap", departures: 10}, {reason: "not_reached", departures: 4}], ["reason", "departures"]));
      await drawn(reasons);
      const reasonTicks = texts(reasons).filter(t => /[A-Z]/.test(t[0] ?? ""));
      const cols = resultColumns(["hour", "on_time_pct", "reason", "my_own"]).map(c => c.label);
      return {ticks, legend: day.textContent, yTicks, reasonTicks, cols};
    });
    expect(got.ticks).toEqual(["4 PM", "7 AM", "12 PM"]);
    expect(got.legend).toContain("Trips seen (%)");
    expect(got.legend).not.toContain("trips_seen_pct");
    expect(got.yTicks.some(t => t.endsWith("…"))).toBe(true);
    expect(got.yTicks).toContain("Route 60, 14:20");
    expect(got.reasonTicks).toEqual(["No usable reports near stop", "Tracking ended before stop"]);
    expect(got.cols).toEqual(["Hour", "On time (%)", "Why untimed", "my_own"]);
  });

  test("an answer's table has plain headers and the untimed reasons in words", async ({page, problems}, info) => {
    desktopOnly({}, info);
    test.setTimeout(90_000);
    await open(page, "explore");
    await page.locator("#explore-question").selectOption("untimed");
    await page.locator(".explore-run").click();
    await expect(page.locator(".explore-status")).toContainText(/\d+ rows? in/, {timeout: 60_000});
    const table = page.locator(".explore-answer table");
    await expect(table.locator("thead")).toContainText("Why untimed");
    await expect(table.locator("thead")).not.toContainText("reason");
    const cells = await table.locator("tbody tr td:nth-child(2), tbody tr th:nth-child(2)").allTextContents();
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.filter(c => /^[a-z_]+$/.test(c)), "codes shown as codes").toEqual([]);
    await expectClean(page, problems);
  });
});

test.describe("the home page's search (DUE-63)", () => {
  test("opens on focus, finds words in any order and stop numbers, and says when nothing matches", async ({page, problems}) => {
    await open(page, "index");
    const box = page.getByRole("combobox", {name: "Find a route or a stop"});
    await expect(box).toBeEnabled();
    await expect(page.locator("#jump-help")).toContainText("a stop number");
    await box.click();
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("option").first()).toContainText("Route");
    await box.fill("ferry clinton");
    await expect(page.getByRole("option").first()).toContainText("Clinton Ferry Terminal");
    await box.fill("178409");
    await expect(page.getByRole("option").first()).toContainText("Clinton Ferry Terminal");
    await expect(page.getByRole("option").first()).toContainText("Stop 178409");
    await box.fill("zzzz");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    const empty = page.locator(".jump-empty");
    await expect(empty).toBeVisible();
    await expect(empty).toContainText("No route or stop matches “zzzz”.");
    await expect(empty.getByRole("link", {name: "all stops"})).toHaveAttribute("href", "stops.html");
    await box.press("Escape");
    await expect(empty).toBeHidden();
    await expectClean(page, problems);
  });

  test("says so, and offers a way on, when the routes and stops could not be loaded", async ({page}) => {
    await useScenario(page, "jump-data-fails");
    await open(page, "index");
    const help = page.locator("#jump-help");
    await expect(help).toContainText("The routes and stops couldn't load.", {timeout: 15_000});
    await expect(help.getByRole("button", {name: "Try again"})).toBeVisible();
    await expect(help.getByRole("link", {name: "all routes"})).toHaveAttribute("href", "routes.html");
    await expect(page.getByRole("combobox", {name: "Find a route or a stop"})).toBeDisabled();
  });
});

test.describe("one vocabulary across pages (DUE-20)", () => {
  test("the predictions table says what it covers when a stop and a route are both picked", async ({page}) => {
    await open(page, "predictions");
    const route = page.locator("#prediction-route");
    await route.selectOption({index: 1});
    const routeName = (await route.locator("option:checked").textContent()).trim();
    const stop = page.locator("#prediction-stop");
    await expect(stop.locator("option").first()).toHaveText("All stops on this route");
    await stop.selectOption({index: 1});
    const tag = page.locator(".slot-table .scope-tag").first();
    await expect(tag).toContainText("every route that stops there, not only");
    await expect(tag).toContainText(routeName);
    await expect(page.locator(".slot-table").nth(1)).toContainText("From 6 PM");
  });

  test("shared helpers give one wording", async ({page}) => {
    await open(page, "index");
    const got = await page.evaluate(async () => {
      const lib = await import("./lib.js");
      return [lib.timeOfDayLabel("early"), lib.timeOfDayLabel("midday"), lib.timeOfDayLabel("evening"), lib.TOO_FEW,
              lib.emptyNote("none", "None of the days chosen is a weekday.").textContent];
    });
    expect(got).toEqual(["Before 7 AM", "9 AM to 3 PM", "From 6 PM", "too few timed", "None of the days chosen is a weekday."]);
  });
});

test.describe("a rider page whose files did not come (EXTRA-V14; Figma 65:3108, 65:3162, 66:2911)", () => {
  // The server answers, and refuses every data file.
  const refuse = page => page.route("**/data/**", route => route.fulfill({status: 503, body: "unavailable", contentType: "text/plain"}));
  for (const name of ["index", "routes", "stops", "ontime", "compare", "replay"]) {
    test(`${name}: every failure is a plain sentence with one Try again under it, inside the page`, async ({page}, info) => {
      await refuse(page);
      await open(page, name);
      const notes = page.locator("main .empty.load-failed:visible");
      await expect(notes.first()).toBeVisible({timeout: 30_000});
      await page.waitForTimeout(1500);
      const wide = page.viewportSize().width;
      const seen = await notes.evaluateAll(all => all.map(n => {
        const b = n.querySelector(".try-again"), r = b.getBoundingClientRect(), words = document.createRange(), s = getComputedStyle(b);
        words.selectNodeContents(n);
        const p = words.getBoundingClientRect();
        return {text: n.textContent, size: Math.round(r.height), left: Math.round(p.left), right: Math.round(p.right), under: r.top - p.top > 15, edge: s.borderTopWidth, slant: getComputedStyle(n).fontStyle};
      }));
      for (const n of seen) {
        expect(n.text, n.text).toMatch(/^[A-Z][^.]* couldn't load\. Try again$/);
        expect(n, n.text).toMatchObject({under: true, edge: "0px", slant: "normal"});
        expect(n.size, n.text).toBeGreaterThanOrEqual(44);
        expect(n.left, n.text).toBeGreaterThanOrEqual(12);
        expect(n.right, n.text).toBeLessThanOrEqual(wide - 8);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      // A failed read is never told as an answer.
      await expect(page.locator("main p:visible", {hasText: "No trip from the last 7 days"})).toHaveCount(0);
      // The keyboard reaches it, sees it and uses it.
      const again = notes.first().getByRole("button", {name: "Try again"});
      await again.focus();
      expect(await again.evaluate(b => getComputedStyle(b).outlineStyle !== "none" || getComputedStyle(b).boxShadow !== "none")).toBe(true);
      await page.unroute("**/data/**");
      await Promise.all([page.waitForEvent("load"), page.keyboard.press("Enter")]);
      await expect(page.locator("main .load-failed:visible")).toHaveCount(0, {timeout: 30_000});
      expect(info.errors).toEqual([]);
    });
  }

  test("stops: the missing list is said where a stop is picked, and no heading stands over nothing", async ({page}) => {
    await refuse(page);
    await open(page, "stops");
    await expect(page.locator(".stop-card .load-failed")).toHaveCount(1, {timeout: 30_000});
    for (const id of ["trip", "at-stop"]) await expect(page.locator(`section#${id}`)).toBeHidden();
    await expect(page.locator("section#all-stops")).toBeVisible();
    const gap = await page.evaluate(() => document.querySelector("#all-stops").getBoundingClientRect().top - document.querySelector(".stop-card .load-failed").getBoundingClientRect().bottom);
    expect(gap).toBeLessThan(260);
  });

  test("compare: without the routes there is no empty list to choose from", async ({page}) => {
    await refuse(page);
    await open(page, "compare");
    await expect(page.locator("main .load-failed").first()).toBeVisible({timeout: 30_000});
    expect(await page.locator("main select:visible").evaluateAll(all => all.filter(s => !s.options.length).length)).toBe(0);
  });

  test("the page's own controls are one family: small corners, a fold mark at the right, 44 pixels for a finger", async ({page}, info) => {
    const phone = info.project.name.startsWith("phone");
    for (const name of ["index", "routes", "stops", "ontime", "compare", "replay"]) {
      await open(page, name);
      await page.waitForTimeout(800);
      const seen = await page.evaluate(() => [...document.querySelectorAll("main :is(.chip, .period-switch button, .show-more, .jump input, .replay-bar button, .slot-day-picker select, .try-again)")]
        .filter(n => n.getClientRects().length).map(n => ({what: `${n.tagName} ${n.className} ${n.id}`, h: Math.round(n.getBoundingClientRect().height), corner: parseFloat(getComputedStyle(n).borderTopLeftRadius)})));
      for (const c of seen) {
        if (phone) expect(c.h, `${name}: ${c.what}`).toBeGreaterThanOrEqual(44);
        if (!/chip/.test(c.what)) expect(c.corner, `${name}: ${c.what}`).toBeLessThanOrEqual(4);
      }
      const folds = page.locator("main details.more:not(.sure) > summary:visible");
      for (const fold of await folds.all()) {
        expect(await fold.evaluate(n => getComputedStyle(n, "::after").content), name).toContain("+");
        const box = await fold.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    }
  });
});

test.describe("the plain Replay page's controls (EXTRA-V18; the select of Figma 25:115)", () => {
  test("day, time, Play and speed: one look, 48 pixels, no word cut, native keys in the order they are drawn", async ({page}, info) => {
    await open(page, "replay");
    const day = page.locator("#day-pick"), speed = page.locator("#replay-speed"), play = page.locator(".replay-play"), clock = page.locator("#replay-clock");
    for (const c of [day, speed, play]) expect((await c.boundingBox()).height).toBeGreaterThanOrEqual(48);
    for (const c of [day, speed]) {
      const fits = await c.evaluate(n => {
        const s = getComputedStyle(n), pen = document.createElement("canvas").getContext("2d");
        pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
        const words = Math.max(...[...n.options].map(o => pen.measureText(o.text).width));
        return n.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - words;
      });
      expect(fits).toBeGreaterThanOrEqual(-1);
    }
    // Figma 111:6196: day and speed in one row, the slider, Play. 111:6457: Play and the slider, the day, the speed.
    const order = info.project.name.startsWith("phone") ? [play, clock, day, speed] : [day, speed, clock, play];
    await order[0].focus();
    for (const next of order.slice(1)) {
      await page.keyboard.press("Tab");
      await expect(next).toBeFocused();
    }
    // Each acts as a native control does.
    await clock.focus();
    const before = Number(await clock.inputValue());
    await page.keyboard.press("ArrowRight");
    expect(Number(await clock.inputValue())).toBeGreaterThan(before);
    await speed.focus();
    await page.keyboard.press("ArrowDown");
    await expect(speed).toHaveValue("900");
  });
});

// Figma 105:5842, 106:5887, 107:5969, 108:5977 (select.js): the picked words
// stand whole in their box, once, on as many lines as they need.
test.describe("a select box shows the whole of what is picked, once", () => {
  const large = page => page.addStyleTag({content: "html { font-size: 200% !important; }"});
  const boxes = page => page.locator("main .whole-value:visible");
  const look = page => boxes(page).evaluateAll(all => all.map(n => {
    const select = n.querySelector("select"), words = n.querySelector(".picked-words"), under = n.querySelector(".picked-under"), s = getComputedStyle(select), pen = document.createElement("canvas").getContext("2d");
    pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const text = select.selectedOptions[0]?.text ?? "", r = words.getBoundingClientRect(), q = select.getBoundingClientRect();
    return {id: select.id, text, drawn: n.classList.contains("drawn"), main: words.firstChild.textContent.replaceAll("\u00a0", " "), more: words.lastChild.textContent, under: under.textContent.replaceAll("\u00a0", " "),
      cut: pen.measureText(text).width > select.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight),
      inside: r.top >= q.top - 1 && r.bottom <= q.bottom + 1 && words.scrollWidth <= words.clientWidth, hidden: words.getAttribute("aria-hidden") === "true" && under.getAttribute("aria-hidden") === "true"};
  }));
  const holds = async page => {
    const all = await look(page);
    expect(all.length).toBeGreaterThan(0);
    for (const n of all) {
      expect(n.hidden, n.id).toBe(true);
      if (n.cut) expect(n.drawn, `${n.id}: "${n.text}" is cut`).toBe(true);
      if (n.drawn) expect(n.inside, `${n.id}: the drawn words are in the box`).toBe(true);
      if (n.text) expect(n.text.startsWith(n.main), n.id).toBe(true);
    }
    return Object.fromEntries(all.map(n => [n.id, n]));
  };
  // With the drawn words and the arrow out of sight, the box is one flat color: the native words are not in it.
  const paintsOnce = async page => {
    const hide = await page.addStyleTag({content: ".picked-words, .whole-value::after { visibility: hidden !important; }"});
    for (const box of await boxes(page).filter({has: page.locator("select")}).all()) {
      if (!await box.evaluate(n => n.classList.contains("drawn"))) continue;
      // Clear of the page's fixed header.
      await box.evaluate(n => n.scrollIntoView({block: "center"}));
      const shot = (await box.locator("select").screenshot()).toString("base64");
      const [id, colors] = await box.evaluate(async (n, data) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()), c = document.createElement("canvas"), edge = Math.ceil(8 * devicePixelRatio), w = c.width = img.width - 2 * edge, h = c.height = img.height - 2 * edge, g = c.getContext("2d");
        g.drawImage(img, -edge, -edge);
        const d = g.getImageData(0, 0, w, h).data, seen = new Set();
        for (let i = 0; i < d.length; i += 4) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
        return [n.querySelector("select").id, seen.size];
      }, shot);
      expect(colors, `${id}: nothing of the native words is painted`).toBe(1);
    }
    await hide.evaluate(n => n.remove());
  };

  for (const [name, hash, id, main, more, under] of [
    ["stops", "#178297", "stop-pick", "SW 6th Ave at Oak Harbor Intermediate School (1 route)", "", ""],
    ["stops", "#178398", "stop-pick", "Harbor Station Transfer Center Bayshore Dr (8 routes)", "", ""],
    ["routes", "#411w", "route-select", "Route 411W", "", ""],
    ["routes", "#9431", "route-select", "NAS Whidbey, morning", "", ""],
    ["routes", "", "route-filter", "All routes and connections", "", ""],
    ["compare", "#two-routes", "route-b", "Route 60", "", "Freeland – Langley – Clinton"],
    ["predictions", "", "prediction-stop", "All stops", "", ""],
    ["data", "", "file-day", "November 20, 2026", "", ""],
    ["explore", "", "explore-question", null, "", ""],
    ["replay", "", "replay-speed", "5 minutes a second", "", ""],
  ]) {
    test(`${name}${hash}: large text at 320, 390 and 768 pixels`, async ({page}) => {
      await page.setViewportSize({width: 320, height: 900});
      await open(page, name, {hash});
      await expect(page.locator(`#${id}`)).toBeVisible();
      await large(page);
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({width, height: 900});
        await page.waitForTimeout(100);
        const seen = (await holds(page))[id];
        expect(seen.drawn).toBe(true);
        if (main) expect(seen).toMatchObject({main, more, under});
        await paintsOnce(page);
      }
    });
  }

  test("at the usual size a value that fits is the native one, and a long one is whole; the stop is always the page's title", async ({page}) => {
    await page.setViewportSize({width: 390, height: 900});
    await open(page, "stops", {hash: "#178409"});
    const seen = await holds(page);
    expect([seen["stop-pick"].drawn, seen["trip-pick"].drawn]).toEqual([true, false]);
    await page.locator("#stop-pick").selectOption("178398");
    await expect.poll(async () => (await look(page))[0].main).toMatch(/^Harbor Station/);
    await holds(page);
    await paintsOnce(page);
    await page.setViewportSize({width: 320, height: 900});
    await open(page, "explore");
    expect((await holds(page))["explore-stop"].drawn).toBe(true);
    await paintsOnce(page);
  });

  test("the departure: time and route in the box, day and trip under it; the keyboard, Back and the page's own picks keep it right", async ({page}) => {
    await page.setViewportSize({width: 320, height: 900});
    await open(page, "stops", {hash: "#178409"});
    await large(page);
    const trip = page.locator("#trip-pick"), said = async () => (await look(page)).find(n => n.id === "trip-pick");
    await expect(trip).toBeEnabled();
    const right = async () => { const n = await said(), [, time, route, id] = n.text.match(/^(.*) · (.*) \(trip (.*)\)$/); expect(n).toMatchObject({main: time, more: route}); expect(n.under).toMatch(new RegExp(`^Nov \\d+ / Trip ${id}$`)); };
    await right();
    const first = await trip.inputValue();
    await trip.focus();
    await page.keyboard.press("ArrowDown");
    await expect(trip).not.toHaveValue(first);
    await right();
    await expect(page.getByRole("combobox", {name: "Pick a departure"})).toHaveValue(await trip.inputValue());
    await page.evaluate(() => { location.hash = "#178398"; });
    await expect(page.locator("#stop-pick")).toHaveValue("178398");
    await expect.poll(async () => (await look(page))[0].main).toMatch(/^Harbor Station/);
    await page.goBack();
    await expect.poll(async () => (await look(page))[0].main).toMatch(/^Clinton Ferry/);
  });

  test("two routes: both keep their letter, and each destination follows its box", async ({page}) => {
    await page.setViewportSize({width: 320, height: 900});
    await open(page, "compare", {hash: "#two-routes"});
    await large(page);
    const pick = (id, label) => page.locator(`#${id}`).selectOption({label});
    await pick("route-a2", "Route 411C · Mount Vernon / Camano Island");
    await pick("route-b", "Route 411W · March Point Anacortes / Oak Harbor");
    const pair = async () => { const s = await holds(page); return [s["route-a2"], s["route-b"]].map(n => `${n.main}: ${n.under}`); };
    expect(await pair()).toEqual(["Route 411C: Mount Vernon / Camano Island", "Route 411W: March Point Anacortes / Oak Harbor"]);
    await pick("route-b", "Route 411C · Mount Vernon / Camano Island");
    await pick("route-a2", "Route 411W · March Point Anacortes / Oak Harbor");
    expect(await pair()).toEqual(["Route 411W: March Point Anacortes / Oak Harbor", "Route 411C: Mount Vernon / Camano Island"]);
  });
});

test("on a tablet no page is wider than its window with text at 200%, and the text keeps at least 500 pixels at the usual size", async ({page}, info) => {
  test.skip(info.project.name !== "desktop-light", "the page grid is the same in both themes");
  test.setTimeout(120_000);
  await page.setViewportSize({width: 768, height: 900});
  for (const name of [...PAGES, "404"]) {
    await open(page, name);
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await wide(), name).toBeLessThanOrEqual(0);
    if (name === "replay") expect(await page.evaluate(() => Math.max(...getComputedStyle(document.querySelector("#quarto-content")).gridTemplateColumns.match(/[\d.]+(?=px)/g).map(Number)))).toBeGreaterThanOrEqual(500);
    await page.addStyleTag({content: "html { font-size: 200% !important; }"});
    expect(await wide(), `${name}, text at 200%`).toBeLessThanOrEqual(0);
  }
});

// DUE-120, DUE-121 and DUE-90.
test.describe("the keyboard and a damaged address", () => {
  for (const name of ["index", "limits", "data", "predictions", "methods", "quality"]) {
    test(`${name}: Shift+Tab never puts the focus behind the fixed header`, async ({page}, info) => {
      test.skip(info.project.name !== "desktop-light", "the same header in every theme and on a phone");
      await open(page, name);
      await page.evaluate(() => { scrollTo(0, document.body.scrollHeight); [...document.querySelectorAll("footer a")].at(-1).focus(); });
      const behind = [];
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press("Shift+Tab");
        const at = await page.evaluate(() => {
          const a = document.activeElement, bar = document.querySelector("#quarto-header"), r = a.getBoundingClientRect();
          return bar.contains(a) || a === document.body || a.matches(".visually-hidden-focusable") ? null : r.bottom > 0 && r.bottom <= bar.getBoundingClientRect().bottom ? a.outerHTML.slice(0, 80) : null;
        });
        if (at) behind.push(at);
      }
      expect(behind).toEqual([]);
    });
  }

  for (const name of ["index", "methods"]) {
    test(`${name}: Tab leaves the search box, and its list closes`, async ({page}) => {
      await open(page, name);
      const input = page.locator(".jump input:visible").first();
      await input.focus();
      await input.pressSequentially("route");
      await expect(input).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Tab");
      await expect(input).toHaveAttribute("aria-expanded", "false");
      expect(await page.evaluate(() => document.activeElement.closest(".jump") == null)).toBe(true);
    });
  }

  for (const [name, hash] of [["replay", ""], ["routes", "#60"]]) {
    test(`${name}: the street map's lines are no stop of the Tab key, and Escape puts a tip away (DUE-103, DUE-104)`, async ({page}, info) => {
      test.skip(info.project.name.startsWith("phone"), "a keyboard's test");
      await open(page, name, {hash});
      const map = page.locator(".leaflet-container").first();
      await expect(map.locator(".route-hit").first()).toBeAttached();
      expect(await map.locator(".route-hit").evaluateAll(all => all.filter(n => n.tabIndex >= 0).length)).toBe(0);
      const marker = map.locator(".leaflet-marker-icon").first();
      await marker.focus();
      await expect(page.locator(".leaflet-tooltip.map-tip")).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(page.locator(".leaflet-tooltip.map-tip")).toHaveCount(0);
      await expect(marker).toBeFocused();
    });
  }

  test("Compare's tabs by the arrow keys, and a new route in the address of Predictions, are kept and followed", async ({page}) => {
    await open(page, "compare");
    await page.locator("#tab-routes, [role=tab]").first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(page).toHaveURL(/#two-routes$/);
    await page.reload();
    await expect(page.locator("#tab-two")).toHaveAttribute("aria-selected", "true");
    await open(page, "predictions");
    const route = page.locator("#prediction-route"), id = await route.evaluate(n => n.options[2].value);
    await page.evaluate(h => { location.hash = `#${h}`; }, id);
    await expect(route).toHaveValue(id);
    await expect(page.locator(".slot-table").first()).toContainText((await route.evaluate(n => n.selectedOptions[0].text)).split(" · ")[0]);
    // Back to the address without a route is all routes again: the picker, its box and the figures.
    await page.goBack();
    await expect(page).toHaveURL(/predictions\.html$/);
    await expect(route).toHaveValue("");
    await expect(page.locator(".whole-value", {has: route}).locator(".picked-words")).toHaveText("All routes");
    await expect(page.locator(".slot-table").first()).toContainText("Every route and stop");
    // An address that names a part of the page keeps the route that is picked.
    await route.selectOption(id);
    await page.evaluate(() => { location.hash = "#by-route-and-stop"; });
    await expect(route).toHaveValue(id);
  });

  for (const [name, what] of [["predictions", "#prediction-route"], ["compare", "#route-a"]]) {
    test(`${name}: an address that cannot be read opens the page as usual`, async ({page, problems}) => {
      await open(page, name, {hash: "#%E0%A4%A"});
      await expect(page.locator(what)).toBeVisible();
      await expectClean(page, problems);
    });
  }
});

// The brief of December 30, item 3 (Figma 4:6, 105:5842, 115:6528, 82:5265): what is picked is
// seen once, in its own box; the heading stays for a screen reader.
test.describe("a picked stop and a picked question are seen once", () => {
  // Every place where `words` can be seen, but for the native select and its options.
  const places = (page, words) => page.evaluate(words => {
    const plain = t => t.replace(/\s+/g, " ").trim(), found = [];
    for (const n of document.querySelectorAll("main *")) {
      if (n.closest("select, .leaflet-container, table, .stop-dir, [hidden]") || ![...n.childNodes].some(c => c.nodeType === 3 && plain(c.data).startsWith(words))) continue;
      const r = n.getBoundingClientRect();
      if (r.width > 2 && r.height > 2 && n.checkVisibility({visibilityProperty: true, contentVisibilityAuto: true}) && !n.closest(".visually-hidden")) found.push(n.closest("[class]").className);
    }
    return found;
  }, words);
  const STOPS = {178297: "SW 6th Ave at Oak Harbor Intermediate School", 178398: "Harbor Station Transfer Center Bayshore Dr"};

  for (const [width, large] of [[320, true], [390, false], [390, true], [768, false], [768, true], [1440, false], [1440, true]]) {
    test(`${width} pixels${large ? ", text at 200%" : ""}`, async ({page}) => {
      await page.setViewportSize({width, height: 900});
      for (const [id, name] of Object.entries(STOPS)) {
        await open(page, "stops", {hash: `#${id}`});
        if (large) await page.addStyleTag({content: "html { font-size: 200% !important; }"});
        await expect(page.locator(".rt-big")).toBeVisible();
        expect(await places(page, name), name).toEqual(["picked-words"]);
        await expect(page.getByRole("heading", {name, exact: true})).toHaveCount(1);
        await expect(page.getByRole("combobox", {name: "Stop", exact: true})).toHaveValue(id);
        // The routes, the days and how many were timed are still said.
        await expect(page.locator(".stop-served")).toContainText(/Served by routes? .*Nov 19 – Nov 20, 2026/);
        await expect(page.locator(".stop-counts")).toContainText(/\d+ of \d+ timed departures.*scheduled/s);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      }
      await open(page, "explore");
      if (large) await page.addStyleTag({content: "html { font-size: 200% !important; }"});
      const question = page.getByRole("combobox", {name: "Question"});
      for (const k of [0, 1]) {
        await question.selectOption({index: k});
        const title = await question.evaluate(n => n.selectedOptions[0].text);
        // The box itself, or the native select when the words fit in it.
        expect((await places(page, title.split(" · ")[0])).filter(c => c !== "picked-words"), title).toEqual([]);
        await expect(page.getByRole("heading", {name: title, exact: true})).toHaveCount(1);
        await expect(page.locator(".explore-about")).toBeVisible();
      }
    });
  }

  test("the title is the native control: the keyboard changes the stop, Back restores it, and the day is said once under a drawn departure", async ({page}) => {
    await page.setViewportSize({width: 390, height: 900});
    await open(page, "stops", {hash: "#178398"});
    const stop = page.locator("#stop-pick"), title = page.locator(".as-title .picked-words");
    await stop.focus();
    await expect(stop).toBeFocused();
    expect(parseFloat(await stop.evaluate(n => getComputedStyle(n).outlineWidth))).toBeGreaterThanOrEqual(2);
    await page.keyboard.press("ArrowDown");
    await expect(stop).not.toHaveValue("178398");
    const name = (await stop.evaluate(n => n.selectedOptions[0].text)).replace(/ \(\d+ routes?\)$/, "");
    await expect(title).toContainText(name);
    await expect(page.locator("h2.stop-name")).toHaveText(name);
    await page.evaluate(() => { location.hash = "#178297"; });
    await expect(title).toContainText(STOPS[178297]);
    await page.goBack();
    await expect(title).toContainText(name);
    await page.addStyleTag({content: "html { font-size: 200% !important; }"});
    if (await page.locator("#record-link").count()) await expect(page.locator("#record-link .record-day")).toBeHidden();
  });
});
