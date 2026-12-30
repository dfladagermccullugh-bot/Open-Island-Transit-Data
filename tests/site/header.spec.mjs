// The header and the menu of every page (Service Atlas P3, DUE-127; Figma
// 87:5462 to 87:5687 and 79:4688): one row at every width and text size, its
// two controls in words, and a menu that the keyboard can open and leave.
import {test, expect, open, expectClean} from "./fixtures.mjs";

const large = page => page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("font-size", "200%", "important")));

for (const doubled of [false, true]) {
  test(`the header keeps one row, whole words and 44-pixel controls at every width${doubled ? ", with text at twice its size" : ""}`, async ({page}) => {
    if (doubled) await large(page);
    await open(page, "ontime");
    for (const width of [320, 360, 390, 430, 576, 768, 991, 992, 1100, 1280, 1320, 1440, 1920]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(120);
      const m = await page.evaluate(() => {
        const wide = document.documentElement.clientWidth, seen = e => e.getClientRects().length > 0;
        const parts = [...document.querySelectorAll(".navbar .navbar-title, .navbar .nav-action, .navbar button, .navbar .nav-link")].filter(seen);
        const box = parts.map(e => [e.textContent.trim() || e.getAttribute("aria-label"), e.getBoundingClientRect()]).sort((a, b) => a[1].left - b[1].left);
        const middle = ([, r]) => (r.top + r.bottom) / 2;
        return {
          height: document.querySelector(".navbar").getBoundingClientRect().height,
          rows: Math.max(...box.map(middle)) - Math.min(...box.map(middle)),
          past: box.filter(([, r]) => r.left < 0 || r.right > wide + 1).map(([t]) => t),
          over: box.slice(1).filter(([, r], i) => r.left < box[i][1].right - 1).map(([t]) => t),
          small: [...document.querySelectorAll(".navbar button, .navbar .nav-action")].filter(seen).filter(e => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).map(e => e.outerHTML.slice(0, 80)),
          spill: document.documentElement.scrollWidth - wide,
        };
      });
      expect(m.height, `height at ${width}px`).toBeLessThanOrEqual(90);
      expect(m.rows, `one row at ${width}px`).toBeLessThan(12);
      expect({past: m.past, over: m.over, small: m.small}, `at ${width}px`).toEqual({past: [], over: [], small: []});
      expect(m.spill, `sideways scroll at ${width}px`).toBeLessThanOrEqual(1);
    }
  });
}

test("the menu names itself, marks the open page, and Escape returns to its button", async ({page, problems}) => {
  await page.setViewportSize({width: 390, height: 844});
  await open(page, "ontime");
  const menu = page.getByRole("button", {name: "Menu", exact: true});
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  expect(await menu.evaluate(n => getComputedStyle(n, "::after").content)).toBe('"Menu"');
  await menu.focus();
  await page.keyboard.press("Enter");
  const close = page.getByRole("button", {name: "Close menu"});
  await expect(close).toBeFocused();
  await expect(close).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#navbarCollapse")).toHaveClass(/\bshow\b/);
  expect(await close.evaluate(n => getComputedStyle(n, "::after").content)).toBe('"Close"');
  const links = page.locator("#navbarCollapse > ul").first().locator("a");
  await expect(links).toHaveCount(7);
  for (const a of await links.all()) expect((await a.boundingBox()).height).toBeGreaterThanOrEqual(44);
  const current = page.locator('#navbarCollapse [aria-current="page"]');
  await expect(current).toHaveText("Trends");
  expect(await current.evaluate(n => getComputedStyle(n, "::after").content)).toContain("Current");
  await expect(page.locator("#navbarCollapse .status-pill")).toBeVisible();
  await links.last().focus();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(links.first()).toBeHidden();
  await expectClean(page, problems);
});

test("the theme control is named, says its state, and moves into the menu when the header has no room", async ({page}, info) => {
  const dark = info.project.name.endsWith("dark");
  const theme = page.getByRole("switch", {name: "Dark theme"}), body = page.locator("body");
  await page.setViewportSize({width: 390, height: 844});
  await open(page, "ontime");
  await expect(theme).toHaveCount(1);
  await expect(theme).toHaveAttribute("aria-checked", String(dark));
  await theme.focus();
  await page.keyboard.press("Space");
  await expect(theme).toHaveAttribute("aria-checked", String(!dark));
  await expect(body).toHaveClass(dark ? /quarto-light/ : /quarto-dark/);
  // Text at twice its size on a small phone: one switch still, in the menu.
  await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
  await page.setViewportSize({width: 320, height: 700});
  await expect(theme).toHaveCount(0);
  await page.getByRole("button", {name: "Menu", exact: true}).click();
  await expect(page.locator("#navbarCollapse")).toHaveClass(/\bshow\b/);
  await expect(theme).toHaveCount(1);
  await expect(theme).toHaveAttribute("aria-checked", String(!dark));
  // The whole menu can be reached in a short window.
  await theme.scrollIntoViewIfNeeded();
  const box = await theme.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(701);
  await theme.click();
  await expect(theme).toHaveAttribute("aria-checked", String(dark));
});

test("the skip link is the first stop and is drawn over the header", async ({page}) => {
  await open(page, "ontime");
  await page.keyboard.press("Tab");
  const skip = page.locator("#quarto-skip-link");
  await expect(skip).toBeFocused();
  const box = await skip.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [box.x + 20, box.y + 20])).toBe("quarto-skip-link");
});
