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

  test("no page is wider than a small phone", async ({page}, info) => {
    test.skip(!info.project.name.startsWith("phone"), "a phone's width");
    await page.setViewportSize({width: 320, height: 700});
    for (const name of ["docs", ...DOCS]) {
      await open(page, name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
    }
  });
});
