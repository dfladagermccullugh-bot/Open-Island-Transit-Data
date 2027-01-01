// Data & docs (Service Atlas P9, DUE-133): the hub, the list of links that its
// eight pages share, and the first screen of each page.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {test, expect, open, expectClean} from "./fixtures.mjs";

// The kept copy of the data: read when this file is loaded, also where no site
// is rendered (the shard inventory).
const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixture/data");
const read = file => JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8"));
const count = n => n.toLocaleString("en-US");
const one = x => `${(100 * x).toFixed(1)}%`;
const HEAD = read("ontime/headline.json").current, BANDS = read("predictions/summary.json"), MONTHS = read("explore/index.json");
const DOCS = ["quality", "predictions", "explore", "data", "methods", "limits", "codebook", "glossary"];

test.describe("the data and docs hub", () => {
  test("lists the eight pages in order, and each opens and leads back", async ({page, problems}) => {
    await open(page, "docs");
    await expect(page.locator("h1")).toHaveText("Data & docs");
    const rows = page.locator(".hub-list a");
    expect(await rows.evaluateAll(all => all.map(a => a.pathname.split("/").pop()))).toEqual(DOCS.map(p => `${p}.html`));
    await expect(page.locator("#hub-quality")).toHaveText(`${one(HEAD.observed / HEAD.scheduled)} of scheduled departures timed`);
    await expect(page.locator("#hub-explore")).toHaveText(`${count(MONTHS.files.reduce((n, f) => n + f.rows, 0))} scheduled departures`);
    await expectClean(page, problems);
    await rows.nth(5).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/limits\.html$/);
    await page.locator(".docs-back").click();
    await expect(page).toHaveURL(/docs\.html$/);
  });

  test("still names every page when its figures cannot load", async ({page}) => {
    await page.route("**/data/**", route => route.fulfill({status: 404, body: ""}));
    await page.goto("docs.html");
    await expect(page.locator(".hub-list a")).toHaveCount(8);
    await expect(page.locator("#hub-quality")).toBeEmpty();
  });

  test("a share that is not there leaves its line empty; a share of zero is shown", async ({page}) => {
    let share = null;
    await page.route("**/data/predictions/summary.json", async route => {
      const res = await route.fetch(), json = await res.json();
      json.by_band["3-5"] = {...json.by_band["3-5"], n: 1, within_1min_share: share};
      return route.fulfill({response: res, json});
    });
    await page.goto("docs.html");
    await expect(page.locator("#hub-quality")).not.toBeEmpty();
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#hub-predictions")).toBeEmpty();
    share = 0;
    await page.reload();
    await expect(page.locator("#hub-predictions")).toHaveText("0.0% within 1 minute, 3 to 5 minutes ahead");
  });
});

test.describe("the first screen of the data and docs pages", () => {
  test("a checksum that the browser will not copy is shown whole and selected", async ({page}) => {
    await page.addInitScript(() => { Object.defineProperty(navigator, "clipboard", {value: {writeText: () => Promise.reject(new Error("denied"))}}); });
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "data");
    const button = page.locator(".month-hash .copy").first();
    await button.click();
    await expect(page.locator(".month-hash .copy-whole")).toHaveText(MONTHS.files[0].sha256);
    expect(await page.evaluate(() => getSelection().toString())).toBe(MONTHS.files[0].sha256);
    await expect(button).toHaveText("Copy SHA-256");
    await expect(page.locator(".month-hash .copy-whole")).toBeVisible();
    await button.click();
    await expect(page.locator(".month-hash .copy-whole")).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });

  test("the share timed, its counts and the two extremes come from the headline", async ({page}) => {
    await open(page, "quality");
    const box = page.locator(".slot-coverage");
    await expect(box.locator(".doc-figure strong")).toHaveText(one(HEAD.observed / HEAD.scheduled));
    await expect(box.locator(".doc-lede")).toContainText(`${count(HEAD.observed)} of ${count(HEAD.scheduled)} scheduled departures`);
    await expect(box.locator("h3")).toHaveText(`What about the other ${count(HEAD.scheduled - HEAD.observed)}?`);
    // Worked out again from the counts: none, then all, of the untimed on time.
    await expect(box.locator(".doc-extremes")).toContainText(`the rate would be ${one(HEAD.on_time / HEAD.scheduled)}.`);
    await expect(box.locator(".doc-extremes")).toContainText(`it would be ${one((HEAD.on_time + HEAD.scheduled - HEAD.observed) / HEAD.scheduled)}.`);
  });

  test("the predictions table has a row for each group of minutes", async ({page}) => {
    await open(page, "predictions");
    const want = BANDS.bands.map(b => BANDS.by_band[b.name]).filter(b => b.n > 0 && b.within_1min_share != null);
    const rows = page.locator(".band-table tbody tr");
    await expect(rows).toHaveCount(want.length);
    for (const [i, b] of want.entries()) {
      await expect(rows.nth(i).locator("strong")).toHaveText(one(b.within_1min_share));
      await expect(rows.nth(i).locator("td").last()).toHaveText(count(b.n));
    }
  });

  test("each month's file downloads with the rows that it names", async ({page}) => {
    await open(page, "data");
    const rows = page.locator(".month-list li");
    await expect(rows).toHaveCount(MONTHS.files.length);
    for (const [i, f] of MONTHS.files.entries()) {
      await expect(rows.nth(i)).toContainText(`${count(f.rows)} rows`);
      const link = rows.nth(i).getByRole("link");
      await expect(link).toHaveAttribute("href", `data/explore/${f.name}`);
      const got = await page.request.get(new URL(await link.getAttribute("href"), page.url()).href);
      expect((await got.text()).trim().split("\n").length - 1).toBe(f.rows);
    }
  });

  test("the example loads nothing until it is run, then answers as a count of the file does", async ({page}, info) => {
    test.skip(info.project.name !== "desktop-light", "one engine start is enough");
    const asked = [];
    page.on("request", r => asked.push(new URL(r.url()).pathname));
    await open(page, "explore");
    await expect(page.locator(".ex-code")).toContainText("GROUP BY route");
    expect(asked.filter(p => /duckdb|departures-/.test(p))).toEqual([]);
    await page.getByRole("button", {name: "Run this example"}).click();
    const at = MONTHS.columns.indexOf("route"), counts = {};
    for (const f of MONTHS.files) for (const line of fs.readFileSync(path.join(DATA, "explore", f.name), "utf8").trim().split("\n").slice(1)) counts[line.split(",")[at]] = (counts[line.split(",")[at]] ?? 0) + 1;
    const [route, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    await expect(page.locator(".ex-result")).toHaveText(`${count(n)} scheduled departures`, {timeout: 30_000});
    await expect(page.locator(".ex-label")).toContainText(route);
  });

  test("every link inside these pages opens a heading that exists", async ({page}) => {
    for (const name of DOCS) {
      await open(page, name);
      const missing = await page.locator('main a[href^="#"]').evaluateAll(all => all.map(a => a.getAttribute("href").slice(1)).filter(id => id && !document.getElementById(decodeURIComponent(id))));
      expect(missing, name).toEqual([]);
    }
  });

  test("the list of sections is beside the text on a wide desk and a fold elsewhere", async ({page}, info) => {
    await open(page, "methods");
    const fold = page.locator(".docs-toc-fold");
    if (info.project.name.startsWith("desktop")) {
      await expect(page.locator("#TOC")).toBeVisible();
      await expect(fold).toBeHidden();
      return;
    }
    await fold.locator("summary").click();
    await fold.getByRole("link", {name: "1. Collection"}).click();
    await expect(page).toHaveURL(/#collection$/);
    await expect(page.locator("#collection")).toBeInViewport();
  });

  test("an address that names a part opens at it, also when the page above fills in late, and lets go when the reader moves", async ({page}) => {
    // The files come late: the page above the part grows after the browser has gone to it.
    await page.route("**/data/**", async route => { await new Promise(r => setTimeout(r, 400)); await route.continue(); });
    const top = id => page.locator(id).evaluate(n => n.getBoundingClientRect().top);
    for (const [name, hash] of [["limits", "#corrections"], ["limits", "#checks"], ["quality", "#schedule-change"], ["quality", "#rider-alerts"]]) {
      await open(page, name, {hash});
      await expect.poll(() => top(hash), `${name}${hash}`).toBeLessThan(150);
      expect(await top(hash), `${name}${hash}`).toBeGreaterThanOrEqual(-2);
    }
    await page.mouse.move(400, 400);
    await page.mouse.wheel(0, -600);
    await expect.poll(() => top("#rider-alerts")).toBeGreaterThan(300);
    const at = await page.evaluate(() => scrollY);
    await page.evaluate(() => document.querySelector("main").append(Object.assign(document.createElement("p"), {textContent: "late"})));
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => scrollY), "the reader's place").toBe(at);
  });

  // The first day of a new schedule (EXTRA-V11; Figma 65:3974 to 65:4271).
  test("a new schedule's first day is told from the published files, without a cause; one schedule says so", async ({page, problems}) => {
    const rows = file => { const [head, ...lines] = fs.readFileSync(path.join(DATA, file), "utf8").trim().split("\n").map(l => l.split(",")); return lines.map(l => Object.fromEntries(head.map((k, i) => [k, l[i]]))); };
    await open(page, "quality");
    const part = page.locator("#schedule-change");
    await expect(part).toContainText("has the same schedule, so there is no change to show");
    await page.route("**/data/ontime/headline.json", async route => { const res = await route.fetch(), head = await res.json(); return route.fulfill({response: res, json: {...head, first_service_date: "2026-11-19", last_service_date: "2026-11-20", timetables: ["2026-09-27", "2026-11-20"]}}); });
    await open(page, "quality");
    const o = rows("ontime/daily.csv").find(r => r.service_date === "2026-11-20"), q = rows("quality/daily.csv"), day = q.find(r => r.service_date === "2026-11-20"), before = q.find(r => r.service_date === "2026-11-19");
    const missing = o.scheduled - o.observed;
    await expect(part.getByRole("heading", {name: `${one(o.observed / o.scheduled)} timed`})).toBeVisible();
    await expect(part).toContainText(`${count(+o.observed)} of ${count(+o.scheduled)} scheduled departures.`);
    await expect(part.getByRole("heading", {name: `${count(missing)} missing times`})).toBeVisible();
    await expect(part).toContainText(`We matched ${one(+day.timepoint_names_resolved_share)}`);
    await expect(part).toContainText(`it was ${one(+before.timepoint_names_resolved_share)}`);
    const bars = await part.locator(".reason-count").allTextContents();
    expect(bars.reduce((n, t) => n + parseInt(t.replace(/,/g, ""), 10), 0), "the reasons add up").toBe(missing);
    await expect(part).toContainText("We don't know whether it changed how many departures we could time.");
    await expect(part).not.toContainText(/because|better|worse|improv/i);
    await expectClean(page, problems);
  });

  test("a first day whose timed count is not given is not told as all missing", async ({page}) => {
    await page.route("**/data/ontime/headline.json", async route => { const res = await route.fetch(), head = await res.json(); return route.fulfill({response: res, json: {...head, first_service_date: "2026-11-19", last_service_date: "2026-11-20", timetables: ["2026-09-27", "2026-11-20"]}}); });
    await page.route("**/data/ontime/daily.csv", async route => {
      const [head, ...lines] = (await (await route.fetch()).text()).trim().split("\n").map(l => l.split(","));
      for (const l of lines) if (l[head.indexOf("service_date")] === "2026-11-20") l[head.indexOf("observed")] = "";
      return route.fulfill({contentType: "text/csv", body: [head, ...lines].map(l => l.join(",")).join("\n")});
    });
    await open(page, "quality");
    const part = page.locator(".cell", {hasText: "The schedule's first day"}).last();
    await expect(part).toBeVisible();
    await expect(page.locator("main")).not.toContainText("missing times");
  });

  // The long pages (EXTRA-V10).
  test("the correction log gives each change its date, its problem across, and the figures before and after", async ({page, problems}, info) => {
    const log = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/corrections.md"), "utf8");
    const want = log.split("\n").filter(l => l.startsWith("|")).length - 2;
    await open(page, "limits", {hash: "#corrections"});
    const table = page.locator(".corrections").getByRole("table");
    await expect(table.getByRole("row")).toHaveCount(want + 1);
    for (const name of ["Date", "Problem", "Before", "After", "Version"]) await expect(table.getByRole("columnheader", {name, exact: true})).toHaveCount(1);
    const box = await table.locator("tbody tr").first().evaluate(r => [...r.cells].map(c => { const b = c.getBoundingClientRect(); return {x: b.x, y: b.y, w: b.width}; }));
    const [date, problem, before, after] = box;
    expect(problem.w, "the problem has a line's width").toBeGreaterThan(280);
    if (info.project.name.startsWith("desktop")) {
      expect(problem.x).toBeGreaterThan(date.x);
      expect(before.y, "side by side").toBeCloseTo(after.y, 0);
      expect(after.x).toBeGreaterThan(before.x + 100);
    } else expect(after.y).toBeGreaterThan(before.y);
    await expectClean(page, problems);
  });

  test("in the tables of Methods and the Codebook the meanings have the room", async ({page}, info) => {
    for (const width of info.project.name.startsWith("phone") ? [320, 390] : [768, 1024, 1440]) {
      await page.setViewportSize({width, height: 844});
      for (const name of ["methods", "codebook"]) {
        await open(page, name);
        const seen = await page.evaluate(() => [...document.querySelectorAll(".doc-page table.table")].filter(t => /Meaning|Definition/.test(t.tHead.rows[0].lastElementChild.textContent)).map(t => {
          const row = t.tBodies[0].rows[0], width = c => c.getBoundingClientRect().width;
          return {last: width(row.lastElementChild), name: row.cells[0].textContent};
        }));
        expect(seen.length).toBeGreaterThan(3);
        for (const s of seen) expect(s.last, `${name} at ${width}, ${s.name}`).toBeGreaterThan(200);
        expect(await page.evaluate(w => document.documentElement.scrollWidth - w, width), `${name} at ${width}`).toBeLessThanOrEqual(0);
      }
    }
  });

  test("the list of sections stays in reach, closes on a choice, and leads to the part under it", async ({page}, info) => {
    test.skip(!info.project.name.startsWith("phone"), "a desk has the list beside the text");
    await open(page, "methods", {hash: "#validation"});
    const fold = page.locator(".docs-toc-fold");
    await expect(fold.locator("summary")).toBeInViewport();
    await fold.locator("summary").focus();
    await page.keyboard.press("Enter");
    await fold.getByRole("link", {name: "Step 5: Time each stop"}).click();
    await expect(page).toHaveURL(/#step-5/);
    await expect(fold).not.toHaveAttribute("open", "");
    const heading = page.getByRole("heading", {name: "Step 5: Time each stop"});
    await expect(heading).toBeInViewport();
    await expect.poll(async () => (await heading.boundingBox()).y - (await fold.boundingBox()).y - (await fold.boundingBox()).height).toBeGreaterThanOrEqual(-1);
  });

  test("the long pages fit a small phone with text at twice its size", async ({page}, info) => {
    test.skip(!info.project.name.startsWith("phone"), "a phone's width");
    await page.setViewportSize({width: 320, height: 700});
    for (const name of ["methods", "limits", "codebook", "glossary", "report-2026-11"]) {
      await open(page, name);
      await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - 320), name).toBeLessThanOrEqual(0);
    }
  });

  // The page does not scroll sideways, so what is too wide is cut, not wide.
  test("each of the day's grades is whole on a small phone with text at twice its size", async ({page}, info) => {
    test.skip(!info.project.name.startsWith("phone"), "a phone's width");
    await page.setViewportSize({width: 390, height: 700});
    await open(page, "quality");
    const edges = () => page.locator(".slot-stats .stat").evaluateAll(all => all.map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.ceil(Math.max(r.right, ...[...e.children].map(c => r.left + c.scrollWidth)))]; }));
    expect(new Set((await edges()).map(([left]) => left)).size, "two columns at the usual size").toBe(2);
    await page.setViewportSize({width: 320, height: 700});
    await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
    await expect.poll(async () => Math.max(...(await edges()).map(([, right]) => right))).toBeLessThanOrEqual(320);
  });

  // The parts under the first screen (EXTRA-V9). (The window of an emulated phone
  // grows with what is too wide for it, so a width is held to 320, not to innerWidth.)
  test("the first four pages fit a small phone with text at twice its size", async ({page}, info) => {
    test.skip(!info.project.name.startsWith("phone"), "a phone's width");
    await page.setViewportSize({width: 320, height: 700});
    for (const name of ["docs", "quality", "predictions", "explore", "data"]) {
      await open(page, name);
      await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - 320), name).toBeLessThanOrEqual(0);
    }
  });

  test("on a phone the files of a day and the rider alerts can be read, and still sort", async ({page, problems}, info) => {
    test.skip(!info.project.name.startsWith("phone"), "a phone's layout");
    for (const width of [390, 320]) {
      await page.setViewportSize({width, height: 844});
      await open(page, "data");
      const table = page.getByRole("table", {name: /^Files for /});
      await expect(table.getByRole("row")).toHaveCount(11);
      // A file's name takes two lines at most, and its link is whole.
      const tall = await table.locator("tbody th a").evaluateAll(l => Math.max(...l.map(a => a.getBoundingClientRect().height)));
      expect(tall, `a file name at ${width}`).toBeLessThan(60);
      expect(await table.evaluate(t => t.parentElement.scrollWidth - t.parentElement.clientWidth), "nothing is cut").toBeLessThanOrEqual(1);
      const sizes = () => table.locator('td[data-label="Size"]').allTextContents();
      const before = await sizes();
      await table.getByRole("button", {name: "Size"}).click();
      expect(await sizes()).not.toEqual(before);
      await expect(table.getByRole("columnheader", {name: "Size"})).toHaveAttribute("aria-sort", "descending");
    }
    await open(page, "quality");
    const alert = page.getByRole("table", {name: /rider alerts/}).locator("tbody th").first();
    expect((await alert.boundingBox()).width, "an alert's text has the page's width").toBeGreaterThan(250);
    await expectClean(page, problems);
  });

  test("the labels of the prediction charts stand clear of each other", async ({page}) => {
    await open(page, "predictions");
    const charts = page.locator('svg[aria-label*="minutes ahead"]');
    await expect(charts).toHaveCount(2);
    for (const chart of await charts.all()) {
      const boxes = await chart.locator("text").evaluateAll(t => t.filter(n => /^\d+–\d+( min)?$/.test(n.textContent)).map(n => { const r = n.getBoundingClientRect(); return [r.left, r.right]; }));
      expect(boxes).toHaveLength(6);
      for (let i = 1; i < boxes.length; i++) expect(boxes[i][0], `label ${i + 1}`).toBeGreaterThan(boxes[i - 1][1]);
    }
  });

  test("the example query is whole, and the day's grades open the quality report", async ({page}) => {
    await open(page, "explore");
    expect(await page.locator(".ex-code").evaluate(n => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1);
    await open(page, "quality");
    const top = async s => (await page.locator(s).first().boundingBox()).y;
    expect(await top("#report .stat-row")).toBeLessThan(await top("#report .health-banner"));
    // The whole line opens a folded section, by keyboard too.
    const fold = page.locator("details.more").first();
    await fold.locator("> summary").focus();
    await page.keyboard.press("Enter");
    await expect(fold).toHaveAttribute("open", "");
  });

  test("no page is wider than a small phone", async ({page}, info) => {
    test.skip(!info.project.name.startsWith("phone"), "a phone's width");
    await page.setViewportSize({width: 320, height: 700});
    for (const name of ["docs", ...DOCS]) {
      await open(page, name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - 320), name).toBeLessThanOrEqual(0);
    }
  });
});

test.describe("a month's report and the page for a wrong address", () => {
  test("the report opens with its days and feeds, keeps its own table and its old address", async ({page, problems}) => {
    await open(page, "report-2026-11", {hash: "#island-transit-real-time-feeds-november-2026"});
    await expect(page.locator("h1")).toHaveText("November 2026");
    await expect(page.locator("#island-transit-real-time-feeds-november-2026")).toBeAttached();
    await expect(page.locator(".report-count")).toHaveText(/12 of 30\s+days archived/);
    await expect(page.locator(".report-strip span")).toHaveCount(30);
    await expect(page.locator(".report-feeds li")).toHaveCount(3);
    const table = page.getByRole("region", {name: "Collection"});
    await expect(table).toBeHidden();
    const summary = page.locator(".fold-box > summary");
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(table).toBeVisible();
    await expect(table).toContainText("vehiclePositions");
    await page.getByRole("link", {name: "Trip coverage"}).click();
    await expect(page).toHaveURL(/#coverage$/);
    await expect(page.locator("#coverage h2, h2#coverage").first()).toBeInViewport();
    await expectClean(page, problems);
  });

  test("both fit from 320 pixels to a desk, and a row of the wrong-address page is one link", async ({page}) => {
    for (const name of ["report-2026-11", "404"]) {
      await page.goto(`${name}.html`);
      for (const width of [320, 390, 768, 991, 992, 1440]) {
        await page.setViewportSize({width, height: 900});
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} at ${width}px`).toBeLessThanOrEqual(0);
      }
    }
    const row = page.locator(".lost-list li").nth(1), box = await row.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    await page.mouse.click(box.x + box.width - 60, box.y + box.height - 12);
    await expect(page).toHaveURL(/routes\.html$/);
  });
});
