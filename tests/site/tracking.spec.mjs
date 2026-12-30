// "How accurate is our tracking?" (Service Atlas P8, Figma page 05) in its
// explanation-only state: no result, no data file, and a way in and back.
import {test, expect, open, settle, expectClean} from "./fixtures.mjs";

test.describe("the tracking comparison", () => {
  test("says there is no comparison yet and shows no figure", async ({page, problems}) => {
    const asked = [];
    page.on("request", r => asked.push(new URL(r.url()).pathname));
    await open(page, "tracking");
    await expect(page.locator("main")).toContainText("We can’t show a reliable comparison yet.");
    // The dates are the only numbers. A share, a count or a number of seconds
    // here would be a result published before it is verified.
    const text = (await page.locator("main").innerText()).replace(/Nov(ember)? 19–25, 2026/gi, "").replace("November 19 – December 6", "");
    expect(text).not.toMatch(/\d/);
    expect(asked.filter(p => /activity|tracking[^/]*\.(json|csv)/.test(p))).toEqual([]);
    await expectClean(page, problems);
  });

  test("the method opens by keyboard and by its own address, and leads back to Compare", async ({page}) => {
    await open(page, "tracking");
    const go = page.getByRole("link", {name: "Read the method"});
    await go.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/tracking\.html#clocks$/);
    await expect(page.locator("#clocks")).toBeInViewport();
    await open(page, "tracking", {hash: "#clocks"});
    await expect(page.locator("#clocks")).toBeInViewport();
    await page.getByRole("link", {name: "Back to Compare"}).click();
    await expect(page).toHaveURL(/compare\.html#agencies$/);
    await expect(page.locator("#tab-agencies")).toHaveAttribute("aria-selected", "true");
  });

  for (const width of [320, 390, 1440]) for (const how of ["Back", "its own link"]) {
    test(`${how} returns to the same place on Compare after the method, at ${width}px`, async ({page, problems}) => {
      await page.setViewportSize({width, height: 844});
      await open(page, "compare");
      await page.locator("#tab-agencies").click();
      const link = page.locator("#to-tracking");
      await link.focus();
      const top = () => link.evaluate(n => Math.round(n.getBoundingClientRect().top)), before = await top();
      const bar = () => page.locator(".tabbar").evaluate(n => n.scrollLeft), strip = await bar();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/tracking\.html$/);
      await page.getByRole("link", {name: "Read the method"}).click();
      await expect(page).toHaveURL(/#clocks$/);
      if (how === "Back") {
        await page.goBack();
        await expect(page).toHaveURL(/tracking\.html$/);
        await page.goBack();
      } else await page.getByRole("link", {name: "Back to Compare"}).click();
      await expect(page).toHaveURL(/compare\.html#agencies$/);
      await settle(page);
      await expect(page.locator("#tab-agencies")).toHaveAttribute("aria-selected", "true");
      await expect(link).toBeFocused();
      await expect.poll(async () => Math.abs(await top() - before)).toBeLessThanOrEqual(2);
      expect(await bar()).toBe(strip);
      // Tab goes on from the link, not from the page's top.
      await page.keyboard.press("Tab");
      expect(await link.evaluate(n => !!(n.compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
      // The place is used once: the tab's address opens at the top again.
      await page.goto("about:blank");
      await open(page, "compare", {hash: "#agencies"});
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await expectClean(page, problems);
    });
  }

  test("a reader who scrolls before Compare has loaded again is not pulled back", async ({page}) => {
    await open(page, "compare");
    await page.locator("#tab-agencies").click();
    const link = page.locator("#to-tracking");
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/tracking\.html$/);
    // One picture keeps the page's load waiting until it is let go.
    let release;
    const held = new Promise(r => { release = r; });
    await page.route("**/late.png", async route => { await held; await route.fulfill({status: 204}); });
    await page.addInitScript(() => addEventListener("DOMContentLoaded", () => { const i = new Image(); i.src = "late.png"; i.hidden = true; document.body.append(i); }));
    await page.goBack({waitUntil: "commit"});
    await expect(link).toBeFocused();
    const top = () => link.evaluate(n => Math.round(n.getBoundingClientRect().top));
    // The charts above the link are in: it stands still.
    let last = null;
    await expect.poll(async () => { const now = await top(), still = now === last; last = now; return still; }, {intervals: [400]}).toBe(true);
    expect(await page.evaluate(() => document.readyState)).toBe("interactive");
    await page.evaluate(() => { dispatchEvent(new WheelEvent("wheel", {deltaY: -300})); scrollBy({top: -300, behavior: "instant"}); });
    const moved = await top();
    expect(moved - last).toBeGreaterThan(200);
    release();
    await page.waitForLoadState("load");
    await page.waitForTimeout(300);
    expect(Math.abs(await top() - moved)).toBeLessThanOrEqual(2);
    await expect(link).toBeFocused();
  });

  test("Compare, Methods and the Overview link to it, and Compare is its section", async ({page}) => {
    await open(page, "methods");
    await expect(page.locator('main a[href$="/tracking.html"], main a[href="tracking.html"]')).toHaveCount(1);
    await open(page, "index");
    await expect(page.locator('.behind .how-measured a[href="tracking.html"]')).toHaveCount(1);
    await open(page, "compare", {hash: "#agencies"});
    await page.locator("#panel-agencies").getByRole("link", {name: "How accurate is our tracking?"}).click();
    await expect(page).toHaveURL(/tracking\.html$/);
    await expect(page.locator('#navbarCollapse a.nav-link[aria-current="true"]')).toHaveText(/Compare/);
  });

  test("leads to what can be checked today: each link opens a part that is there", async ({page, problems}) => {
    await open(page, "tracking");
    const links = await page.locator("#today .hub-list a").evaluateAll(l => l.map(a => a.href.split("/").at(-1)));
    expect(links).toEqual(["limits.html#checks", "quality.html", "quality.html#schedule-change", "limits.html#corrections"]);
    for (const href of links.filter(h => h.includes("#"))) {
      const [name, hash] = href.split(".html");
      await open(page, name, {hash});
      await expect(page.locator(hash)).toBeInViewport();
    }
    await expectClean(page, problems);
  });

  for (const width of [320, 390, 768, 992, 1440]) {
    test(`fits a window ${width} pixels wide, with large targets`, async ({page}) => {
      await page.setViewportSize({width, height: 844});
      await open(page, "tracking");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      for (const box of await page.locator(".tracking-btn").evaluateAll(all => all.map(a => a.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
      const first = await page.locator(".tracking-first .tracking-btn").boundingBox();
      expect(first.y + first.height).toBeLessThanOrEqual(844);
    });
  }
});
