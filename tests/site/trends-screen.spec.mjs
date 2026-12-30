// The first screen of Trends (Service Atlas P7, DUE-131): every hour of every
// day, from a day's share on time to the departures behind one hour, and to
// one of them on its stop's page and back.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {test, expect, open, settle, expectClean} from "./fixtures.mjs";

// The kept copy of the data, which the tested site is rendered from: read when
// this file is loaded, also where no site is rendered (the shard inventory).
const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixture/data");
const read = file => JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8"));
const count = n => n.toLocaleString("en-US");
const GRID = read("views/trends/hour-date.json");
const DAYS = Object.keys(GRID.hours).sort();
const all = DAYS.flatMap(d => Object.entries(GRID.hours[d]).map(([hr, v]) => ({d, hr: +hr, ...Object.fromEntries(GRID.columns.map((c, i) => [c, v[i]]))})));
const worst = all.filter(c => c.observed >= 10).reduce((a, c) => c.late > a.late ? c : a);
const cell = (page, c) => page.locator(`.hd-cell[data-day="${c.d}"][data-hour="${c.hr}"]`);

test.describe("the first screen of Trends", () => {
  test("every hour with departures is a cell; the totals are the grid's; a rate and a count are told apart", async ({page, problems}) => {
    await open(page, "ontime");
    await expect(page.locator(".hd-cell")).toHaveCount(all.length);
    const sum = k => all.reduce((t, c) => t + c[k], 0);
    await expect(page.locator(".hd-overall")).toContainText(`${(100 * sum("on_time") / sum("observed")).toFixed(1)}% on time`);
    await expect(page.locator(".hd-overall")).toContainText(`${count(sum("on_time"))} of ${count(sum("observed"))} timed departures`);
    await expect(page.locator(".hd-overall")).toContainText(`${count(sum("scheduled") - sum("observed"))} more were untimed`);
    await expect(cell(page, worst)).toHaveAttribute("aria-label", new RegExp(`${worst.late} late, ${worst.observed} of ${worst.scheduled} timed$`));
    // Too few timed: a dot, not a rate.
    const few = all.find(c => c.observed < 10);
    if (few) await expect(cell(page, few)).toHaveText("·");
    // The shade never contradicts the number (80 and 60 are the limits).
    const wrong = await page.locator(".hd-cell").evaluateAll(cs => cs.filter(c => {
      const v = parseFloat(c.textContent);
      return !Number.isNaN(v) && !c.classList.contains(v >= 80 ? "band-good" : v >= 60 ? "band-warning" : "band-critical");
    }).map(c => c.getAttribute("aria-label")));
    expect(wrong).toEqual([]);
    await page.getByRole("button", {name: "Late departures", exact: true}).click();
    await expect(cell(page, worst)).toHaveText(String(worst.late));
    await expect(page.locator(".hd-key").first()).toContainText("Each number counts late departures.");
    await expect(page.locator(".hd-about")).toContainText("Untimed departures are in neither the share nor the late count.");
    await expectClean(page, problems);
  });

  test("the grid is one Tab stop; the arrows move by hour and day", async ({page}) => {
    await open(page, "ontime", {query: "?hours=open"});
    await expect(page.locator('.hd-cell[tabindex="0"]')).toHaveCount(1);
    await cell(page, worst).focus();
    const before = all.filter(c => c.d === worst.d && c.hr < worst.hr).at(-1);
    await page.keyboard.press("ArrowUp");
    await expect(cell(page, before)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(cell(page, worst)).toBeFocused();
    await expect(page.locator('.hd-cell[tabindex="0"]')).toHaveCount(1);
  });

  test("the hour with the most late departures opens to its stops, one stop, one departure, and Back", async ({page, problems}) => {
    // The kept data is from before the stop position was kept: give each row one.
    await page.route("**/data/views/trends/hours/*.json", async route => {
      const res = await route.fetch(), day = await res.json();
      day.rows.forEach((r, i) => { r[3] ??= i + 1; });
      return route.fulfill({response: res, json: day});
    });
    await open(page, "ontime");
    await page.getByRole("button", {name: "Hour with the most late departures"}).click();
    const panel = page.locator("#hour-panel");
    await expect(panel.locator(".hour-title")).toBeFocused();
    await expect(cell(page, worst)).toHaveAttribute("aria-pressed", "true");
    for (const [word, n] of [["on time", worst.on_time], ["late", worst.late], ["early", worst.early]]) {
      await expect(panel.locator(".hour-n", {has: page.locator("span", {hasText: new RegExp(`^${word}$`)})}).locator("strong")).toHaveText(count(n));
    }
    await expect(panel.locator(".hour-lead")).toHaveText(`${count(worst.late)} of ${count(worst.observed)} timed departures ran late`);
    await expect(panel.locator(".hour-sum")).toContainText(worst.scheduled === worst.observed ? `All ${count(worst.scheduled)} scheduled departures were timed.` : `${count(worst.observed)} of ${count(worst.scheduled)} scheduled departures were timed. ${count(worst.scheduled - worst.observed)} `);
    // The stops' late departures add up to the hour's, in the list and on the map.
    const each = await panel.locator(".hour-stop-n").allTextContents();
    expect(each.reduce((t, x) => t + parseInt(x, 10), 0)).toBe(worst.late);
    await expect(panel.locator(".ov-mark")).toHaveCount(each.length);
    await expect(panel.locator(".hour-records h3")).toHaveText(new RegExp(`^${worst.late} late departures?$`));
    const first = panel.locator(".hour-stops button").first(), stop = await first.getAttribute("data-stop"), n = parseInt(each[0], 10);
    await first.click();
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(panel.locator(".hour-records tbody tr")).toHaveCount(n);
    await expect(panel.locator(".ov-mark.on")).toHaveCount(1);
    // The stop's own count, never the hour's.
    await expect(panel.locator(".hour-one")).toHaveText(new RegExp(`^${n} of \\d+ timed departures? ran late\\.$`));
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({day: worst.d, hour: String(worst.hr), stop});
    // To the stop's page, and Back to the same hour and stop.
    await panel.locator(".hour-records tbody a").first().click();
    await expect(page).toHaveURL(new RegExp(`stops\\.html.*#${stop}$`));
    await page.goBack();
    await settle(page);
    await expect(panel.locator(`.hour-stops button[data-stop="${stop}"]`)).toHaveAttribute("aria-pressed", "true");
    await expect(panel.locator(".hour-records tbody tr")).toHaveCount(n);
    // Closed: the address and the grid are as they were, the keyboard on its hour.
    await panel.getByRole("button", {name: "Close this hour"}).click();
    await expect(cell(page, worst)).toBeFocused();
    expect(new URL(page.url()).search).toBe("");
    await expectClean(page, problems);
  });

  for (const way of ["still", "moved"]) {
    test(`Back from a departure: ${way === "still" ? "the same link at the same height, with the focus" : "a reader who moves before the hour is there keeps their place"}`, async ({page}, info) => {
      await open(page, "ontime", {query: `?day=${worst.d}&hour=${worst.hr}`});
      const links = page.locator("#hour-panel .hour-records tbody a"), n = Math.min(3, await links.count() - 1), link = links.nth(n);
      await expect(page.locator(".hour-title")).toBeFocused();
      await link.evaluate(a => scrollBy({top: a.getBoundingClientRect().top - 333, behavior: "instant"}));
      const href = await link.getAttribute("href"), top = () => page.evaluate(h => [...document.querySelectorAll("#hour-panel .hour-records a")].find(a => a.getAttribute("href") === h)?.getBoundingClientRect().top ?? null, href);
      const before = await top();
      if (info.project.name.startsWith("phone")) await link.tap(); else { await link.evaluate(a => a.focus({preventScroll: true})); await page.keyboard.press("Enter"); }
      await expect(page).toHaveURL(/stops\.html/);
      let release = () => {};
      if (way === "moved") {
        const held = new Promise(done => { release = done; });
        await page.route("**/data/views/trends/hours/*.json", async route => { await held; return route.continue(); });
      }
      await page.goBack({waitUntil: way === "moved" ? "commit" : "load"});
      if (way === "moved") {
        await expect(page.locator(".hd-cell").first()).toBeVisible();
        await page.keyboard.press("Shift");
        const y = await page.evaluate(() => { scrollTo({top: 40, behavior: "instant"}); return scrollY; });
        release();
        await expect(links.first()).toBeAttached();
        await page.waitForTimeout(600);
        expect(await page.evaluate(() => scrollY)).toBe(y);
        expect(await page.evaluate(() => document.querySelector("#hour-panel").contains(document.activeElement))).toBe(false);
        return;
      }
      await settle(page);
      await expect(links.nth(n)).toBeFocused();
      await page.waitForTimeout(600);
      expect(Math.abs(await top() - before)).toBeLessThanOrEqual(2);
      // The next Tab goes on from there, and Close goes back to the hour's cell.
      await page.getByRole("button", {name: "Close this hour"}).click();
      await expect(cell(page, worst)).toBeFocused();
    });
  }

  test("a day that the replay holds opens at the exact departure", async ({page}) => {
    await page.route("**/data/views/trends/hours/*.json", async route => {
      const res = await route.fetch(), day = await res.json();
      day.rows.forEach((r, i) => { r[3] ??= i + 1; });
      return route.fulfill({response: res, json: day});
    });
    await page.route("**/data/views/stops/index.json", async route => {
      const res = await route.fetch(), index = await res.json();
      return route.fulfill({response: res, json: {...index, mark: {version: "s1", hex: 8, days: [worst.d]}}});
    });
    await open(page, "ontime", {query: `?day=${worst.d}&hour=${worst.hr}`});
    await expect(page.locator("#hour-panel .hour-records tbody a").first()).toHaveAttribute("href", new RegExp(`^stops\\.html\\?dep=${worst.d}~[^~]+~\\d+#`));
  });

  test("an hour whose departures cannot be read says so, and the address keeps it", async ({page}) => {
    await page.route("**/data/views/trends/hours/*.json", route => route.abort("internetdisconnected"));
    await open(page, "ontime", {query: `?day=${worst.d}&hour=${worst.hr}`});
    await expect(page.locator("#hour-panel")).toContainText("This hour's departures could not be loaded.");
    await expect(page.locator("#hour-panel .try-again")).toBeVisible();
    expect(new URL(page.url()).searchParams.get("day")).toBe(worst.d);
  });

  // Four weeks of days made from the kept two, so that a narrow window cannot
  // show them all: November 24 to December 21, with no service on November 26.
  const LONG = Array.from({length: 28}, (_, i) => new Date(Date.UTC(2026, 10, 24 + i, 12)).toISOString().slice(0, 10));
  const fourWeeks = page => page.route("**/data/views/trends/hour-date.json", route => route.fulfill({json:
    {...GRID, hours: Object.fromEntries(LONG.filter(d => d !== "2026-11-26").map((d, i) => [d, GRID.hours[DAYS[i % DAYS.length]]]))}}));
  // At rest: which dates are in view, whether any text of the grid lies partly
  // under the hours' column or past the right edge, and the days' widths.
  const atRest = page => page.locator(".hd-scroll").evaluate(async s => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = s.getBoundingClientRect(), rail = s.querySelector(".hd-bars th").getBoundingClientRect().right;
    const cut = [], heads = [...s.querySelectorAll(".hd-dates th")];
    for (const n of s.querySelectorAll(".hd-n, .hd-dates th span:last-child, .hd-cell, .hd-no")) {
      const r = document.createRange(); r.selectNodeContents(n);
      const t = r.getBoundingClientRect();
      if (t.width && t.right > rail && t.left < box.right && (t.left < rail - .5 || t.right > box.right + .5)) cut.push(n.textContent);
    }
    const whole = heads.filter(x => { const r = x.getBoundingClientRect(); return r.left >= rail - 1 && r.right <= box.right + 1; });
    return {cut, days: whole.map(x => x.textContent.slice(-2)), part: heads.filter(x => { const r = x.getBoundingClientRect(); return r.right > rail + 1 && r.left < box.right - 1; }).length, width: heads[0].getBoundingClientRect().width};
  });

  test("only whole days are in view beside the hours, the newest first, at every width", async ({page}, info) => {
    await fourWeeks(page);
    await open(page, "ontime");
    for (const width of [320, 390, 430, 768, 991, 992, 1280, 1440]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(120);
      const v = await atRest(page);
      expect(v.cut, `text cut at ${width}px`).toEqual([]);
      expect(v.days.length, `whole days at ${width}px`).toBe(v.part);
      expect(v.days.at(-1), `newest day at ${width}px`).toBe("21");
      expect(v.width, `a day's width at ${width}px`).toBeGreaterThanOrEqual(info.project.name.startsWith("phone") ? 43.9 : 35.9);
    }
  });

  test("days that cross into a new year name both years", async ({page}) => {
    const days = Array.from({length: 28}, (_, i) => new Date(Date.UTC(2026, 11, 8 + i, 12)).toISOString().slice(0, 10));
    await page.route("**/data/views/trends/hour-date.json", route => route.fulfill({json: {...GRID, hours: Object.fromEntries(days.map((d, i) => [d, GRID.hours[DAYS[i % DAYS.length]]]))}}));
    await open(page, "ontime");
    await expect(page.locator(".trend-screen .ov-eyebrow, .ov-eyebrow").first()).toContainText("Dec 8, 2026 – Jan 4, 2027");
  });

  test("Earlier and Latest move by whole days, and the arrow keys bring a day clear of the hours", async ({page}) => {
    await page.emulateMedia({reducedMotion: "reduce"});
    await fourWeeks(page);
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "ontime");
    const newest = await atRest(page);
    await expect(page.getByRole("button", {name: "Latest"})).toHaveAttribute("aria-disabled", "true");
    await page.getByRole("button", {name: "Earlier"}).click();
    const before = await atRest(page);
    expect(before.cut).toEqual([]);
    expect(+before.days.at(-1)).toBe(+newest.days[0] - 1);
    await expect(page.locator(".hd-span")).toHaveText(`Dec ${+before.days[0]} – ${+before.days.at(-1)}`);
    await page.getByRole("button", {name: "Latest"}).click();
    expect((await atRest(page)).days).toEqual(newest.days);
    // Eight steps to the left from the newest day.
    await page.locator('.hd-cell[data-day="2026-12-21"][data-hour="15"]').focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft");
    const at = page.locator('.hd-cell[data-day="2026-12-13"][data-hour="15"]');
    await expect(at).toBeFocused();
    const v = await atRest(page);
    expect(v.cut).toEqual([]);
    expect(v.days).toContain("13");
  });

  test("each pager arrow stays with its word and the dates stay whole, at every place and width", async ({page}) => {
    await page.emulateMedia({reducedMotion: "reduce"});
    await fourWeeks(page);
    const met = new Set();
    for (const width of [320, 360, 390, 430, 576, 768]) {
      await page.setViewportSize({width, height: 900});
      await open(page, "ontime");
      const words = await page.locator(".hd-worst").evaluate(b => {
        const g = document.createRange(); g.selectNodeContents(b.firstChild);
        return g.getClientRects().length;
      });
      expect(words, `the button's words on one line at ${width}px`).toBe(1);
      // The title is one line, and its size is its own: the page's text keeps one size.
      expect(await page.evaluate(() => {
        const title = document.querySelector("h1.ov-title"), size = e => parseFloat(getComputedStyle(e).fontSize);
        return {lines: Math.round(title.getBoundingClientRect().height / (size(title) * 1.1)), text: size(document.querySelector(".hd-overall")) === size(document.body)};
      }), `the title at ${width}px`).toEqual({lines: 1, text: true});
      const pager = page.locator(".hd-pager");
      if (!await pager.isVisible()) continue;
      // Back to the first days by every place on the way: within a month and across two.
      const said = new Set();
      for (let i = 0; i < 8; i++) {
        const v = await pager.evaluate(p => {
          const box = p.getBoundingClientRect(), parts = [...p.children].map(e => {
            const g = document.createRange(); g.selectNodeContents(e);
            const lines = [...g.getClientRects()], b = g.getBoundingClientRect();
            return {text: e.textContent, one: Math.max(...lines.map(x => x.top)) < Math.min(...lines.map(x => x.bottom)), inside: b.left >= box.left - 1 && b.right <= box.right + 1, l: b.left, r: b.right, t: b.top, b: b.bottom, h: e.getBoundingClientRect().height};
          });
          const apart = (a, b) => a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
          return {parts, apart: parts.every((a, i) => parts.slice(i + 1).every(b => apart(a, b)))};
        });
        for (const x of v.parts) expect(x, `${x.text} at ${width}px`).toMatchObject({one: true, inside: true});
        expect(v.apart, `nothing overlaps at ${width}px`).toBe(true);
        for (const x of [v.parts[0], v.parts[2]]) expect(x.h).toBeGreaterThanOrEqual(44);
        said.add(v.parts[1].text);
        const earlier = page.getByRole("button", {name: "Earlier"});
        if (await earlier.getAttribute("aria-disabled") === "true") break;
        await earlier.click();
      }
      expect([...said].at(-1)).toMatch(/^Nov 24 – /);
      for (const x of said) met.add(x);
    }
    // Both kinds of span were met: two months, and one month named once.
    expect([...met].some(x => /^Nov \d+ – Dec \d+$/.test(x))).toBe(true);
    expect([...met].some(x => /^Dec \d+ – \d+$/.test(x))).toBe(true);
  });

  test("with motion, quick presses of Earlier each move a whole page, and the dates never step back", async ({page}) => {
    await page.emulateMedia({reducedMotion: "no-preference"});
    await fourWeeks(page);
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "ontime");
    const newest = await atRest(page), said = await page.evaluate(async () => {
      const span = document.querySelector(".hd-span"), earlier = document.querySelector(".hd-move"), out = [];
      const watch = new MutationObserver(() => { if (out.at(-1) !== span.textContent) out.push(span.textContent); });
      watch.observe(span, {childList: true, characterData: true, subtree: true});
      earlier.click();
      await new Promise(r => setTimeout(r, 80));
      earlier.click();
      await new Promise(r => setTimeout(r, 1500));
      watch.disconnect();
      return out;
    });
    expect(said, "one change for each press").toHaveLength(2);
    const at = await atRest(page);
    expect(at.cut).toEqual([]);
    expect(+at.days.at(-1)).toBe(+newest.days[0] - 1 - newest.days.length);
    await expect(page.locator(".hd-span")).toHaveText(said[1]);
    // The reader's own scroll is followed again.
    await page.locator(".hd-scroll").evaluate(s => { s.scrollLeft = 0; });
    await expect(page.locator(".hd-span")).toContainText("Nov 24");
  });

  test("a link, a reload and Back bring the picked day into view, and closing it returns to its hour", async ({page}) => {
    await fourWeeks(page);
    await page.route("**/data/views/trends/hours/*.json", async route => {
      const res = await page.request.get(new URL(`data/views/trends/hours/${worst.d}.json`, page.url()).href);
      return route.fulfill({json: await res.json()});
    });
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "ontime", {query: `?day=2026-12-08&hour=${worst.hr}&show=late`});
    const day = page.locator(`.hd-cell[data-day="2026-12-08"][data-hour="${worst.hr}"]`);
    const seen = async () => {
      const v = await atRest(page);
      expect(v.days).toContain("08");
      expect(v.cut).toEqual([]);
    };
    await expect(page.locator(".hour-title")).toBeFocused();
    await seen();
    // The count of late departures is kept in the address too.
    await expect(page.getByRole("button", {name: "Late departures", exact: true})).toHaveAttribute("aria-pressed", "true");
    await page.locator(".hour-records tbody a").first().click();
    await expect(page).toHaveURL(/stops\.html/);
    await page.goBack();
    await settle(page);
    // Back to the departure that was opened, not to the hour's heading.
    await expect(page.locator(".hour-records tbody a").first()).toBeFocused();
    await seen();
    await expect(page.getByRole("button", {name: "Late departures", exact: true})).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", {name: "Close this hour"}).click();
    await expect(day).toBeFocused();
    await seen();
  });

  const desk = info => info.project.name.startsWith("desktop");

  test("at a desk the day bars stand alone; the hours are one press away, in the same columns, and the address, a reload and Back keep them", async ({page, problems}, info) => {
    test.skip(!desk(info), "a phone shows the hours at once");
    await fourWeeks(page);
    await page.setViewportSize({width: 1440, height: 960});
    await open(page, "ontime");
    await expect(page.locator("h1.ov-title")).toHaveText("On time by service day", {useInnerText: true});
    const more = page.getByRole("button", {name: "Every hour of each day"}), any = page.locator(".hd-cell").first();
    await expect(any).toBeHidden();
    await expect(more).toHaveAttribute("aria-expanded", "false");
    // The bars have the frame's share of the window (396 of 960 pixels), and the way to the hours is in the first window.
    const seen = await page.evaluate(() => ({bars: document.querySelector(".hd-bars").getBoundingClientRect().height, more: document.querySelector(".hd-more").getBoundingClientRect().top}));
    expect(seen.bars).toBeGreaterThan(390);
    expect(seen.more).toBeLessThan(940);
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(any).toBeVisible();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(more).toBeFocused();
    expect(new URL(page.url()).searchParams.get("hours")).toBe("open");
    const columns = await page.evaluate(() => { const x = s => [...document.querySelectorAll(s)].map(e => Math.round(e.getBoundingClientRect().left)); return [x(".hd-days .hd-dates th"), x(".hd-hours thead th")]; });
    expect(columns[1]).toEqual(columns[0]);
    // The next Tab goes into the hours.
    await page.keyboard.press("Tab");
    await expect(page.locator(".hd-cell:focus")).toHaveCount(1);
    await page.reload();
    await settle(page);
    await expect(any).toBeVisible();
    await page.locator(".hd-next").click();
    await expect(page).toHaveURL(/compare\.html/);
    await page.goBack();
    await settle(page);
    await expect(any).toBeVisible();
    await more.click();
    await expect(any).toBeHidden();
    expect(new URL(page.url()).search).toBe("");
    await expectClean(page, problems);
  });

  test("at 390 pixels seven whole days show, each 44 pixels wide, with the hours in view", async ({page}) => {
    await fourWeeks(page);
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "ontime");
    await expect(page.locator("h1.ov-title")).toHaveText("On time by day and hour", {useInnerText: true});
    await expect(page.locator(".hd-more")).toBeHidden();
    await expect(page.locator(".hd-cell").last()).toBeVisible();
    const v = await atRest(page);
    expect(v.days).toEqual(["15", "16", "17", "18", "19", "20", "21"]);
    expect(v.width).toBeGreaterThanOrEqual(43.9);
    expect(v.cut).toEqual([]);
  });

  test("the late counts stand on a scale of their own, from 0 to a round number", async ({page}) => {
    await open(page, "ontime", {query: "?show=late"});
    const ticks = (await page.locator(".hd-tick").allTextContents()).filter(Boolean).map(t => +t.replace(/,/g, ""));
    const most = Math.max(...DAYS.map(d => all.filter(c => c.d === d).reduce((t, c) => t + c.late, 0)));
    expect(ticks[0]).toBeGreaterThanOrEqual(most);
    expect(ticks.at(-1)).toBe(0);
    await expect(page.locator(".hd-busy")).toBeVisible();
    const tall = await page.locator(".hd-bar").evaluateAll(bs => bs.map(b => parseFloat(b.style.height)));
    expect(Math.max(...tall)).toBeCloseTo(100 * most / ticks[0], 1);
  });

  test("the charts under the first screen are closed; a press, an address and Back open them", async ({page}) => {
    await open(page, "ontime");
    const names = ["Which hours repeat each week?", "Is it getting better or worse?", "Which routes run best?"];
    await expect(page.locator(".trend-fold > summary h2")).toHaveText(names);
    expect(await page.locator(".trend-fold").evaluateAll(fs => fs.map(f => f.open))).toEqual([false, false, false]);
    await page.locator("#routes-best-to-worst > summary").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".route-rank")).toBeVisible();
    await page.locator(".route-rank a").first().click();
    await expect(page).toHaveURL(/routes\.html/);
    await page.goBack();
    await settle(page);
    await expect(page.locator(".route-rank")).toBeVisible();
    for (const [hash, inside] of [["over-time", ".slot-chart figure"], ["on-time-by-hour-and-day-of-the-week", ".heatmap"]]) {
      await page.goto("about:blank");
      await open(page, "ontime", {hash: `#${hash}`});
      await expect(page.locator(inside).first()).toBeVisible();
    }
  });

  test("an hour with none late, none timed or all timed says so plainly", async ({page}) => {
    const d = DAYS.at(-1), at = {};
    await page.route("**/data/views/trends/hour-date.json", route => {
      const set = (hr, v) => { at[hr] = v; return [hr, GRID.columns.map(c => v[c] ?? 0)]; };
      return route.fulfill({json: {...GRID, hours: {...GRID.hours, [d]: Object.fromEntries([set(9, {scheduled: 12, observed: 12, on_time: 12}), set(10, {scheduled: 3}), set(11, {scheduled: 5, observed: 1, late: 1})])}}});
    });
    const lead = page.locator(".hour-lead"), timed = page.locator(".hour-timed");
    for (const [hour, a, b] of [[9, "0 of 12 timed departures ran late", "All 12 scheduled departures were timed."], [10, "No departure was timed", "0 of 3 scheduled departures were timed. 3 were untimed."], [11, "1 of 1 timed departure ran late", "1 of 5 scheduled departures was timed. 4 were untimed."]]) {
      await open(page, "ontime", {query: `?day=${d}&hour=${hour}`});
      await expect(lead).toHaveText(a);
      await expect(timed).toHaveText(b);
    }
  });

  test("the keyboard meets the hour's parts in the order they are seen: at a desk list, map, departures; on a phone list, departures, map", async ({page}) => {
    await open(page, "ontime", {query: `?day=${worst.d}&hour=${worst.hr}`});
    await expect(page.locator(".hour-records tbody a").first()).toBeAttached();
    const order = () => page.evaluate(() => ({dom: [...document.querySelector(".hour-split").children].map(e => e.className.split(" ")[0]), odd: document.querySelectorAll("#hour-panel [tabindex]:not([tabindex='0'], [tabindex='-1'])").length,
      seen: ["hour-where", "hour-map", "hour-records"].map(c => { const r = document.querySelector(`.${c}`).getBoundingClientRect(); return [c, Math.round(r.top), Math.round(r.left)]; }).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0])}));
    for (const [width, want] of [[1440, ["hour-where", "hour-map", "hour-records"]], [390, ["hour-where", "hour-records", "hour-map"]], [992, ["hour-where", "hour-map", "hour-records"]]]) {
      await page.setViewportSize({width, height: 900});
      await expect.poll(async () => (await order()).dom, `at ${width}px`).toEqual(want);
      expect(await order()).toEqual({dom: want, seen: want, odd: 0});
    }
  });

  test("where a column has no room, a control sorts by it: by stop on a phone, by route too with larger text", async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await open(page, "ontime", {query: `?day=${worst.d}&hour=${worst.hr}`});
    const sort = page.getByLabel("Sort by"), rows = sel => page.locator(`.hour-records tbody ${sel}`).allTextContents();
    await expect(sort).toBeVisible();
    await sort.selectOption("stop");
    const stops = await rows(".hour-under-stop");
    expect(stops).toEqual([...stops].sort((a, b) => a.localeCompare(b, "en", {numeric: true})));
    // One stop: its own table has all its columns, so no control.
    await page.locator(".hour-stops button").first().click();
    await expect(sort).toBeHidden();
    await page.locator(".hour-stops button").first().click();
    await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
    await expect(page.locator(".hour-records th", {hasText: "Route"}).first()).toBeHidden();
    await sort.selectOption("route");
    const routes = await rows(".hour-under-route");
    expect(routes).toEqual([...routes].sort((a, b) => a.localeCompare(b, "en", {numeric: true})));
    expect((await sort.boundingBox()).height).toBeGreaterThanOrEqual(44);
    // A header that is still there and the control say the same.
    await page.locator(".hour-records th button", {hasText: "Minutes late"}).click();
    await expect(sort).toHaveValue("late");
  });

  // Text at twice its size (the page's root size, as a stand-in for a reader's own setting): every word stays on the page,
  // whole, with no sideways scroll of the page, and "100" keeps its cell.
  for (const width of [320, 390, 768]) {
    test(`text at twice its size, ${width} pixels wide: nothing is cut, and nothing runs off the page`, async ({page}) => {
      await fourWeeks(page);
      await page.route("**/data/views/trends/hours/*.json", async route => {
        const res = await page.request.get(new URL(`data/views/trends/hours/${worst.d}.json`, page.url()).href);
        return route.fulfill({json: await res.json()});
      });
      await page.setViewportSize({width, height: 900});
      await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("font-size", "200%", "important")));
      await open(page, "ontime", {query: `?day=2026-12-08&hour=${worst.hr}`});
      await expect(page.locator(".hour-records tbody a").first()).toBeVisible();
      const look = () => page.evaluate(() => {
        const root = document.documentElement, out = [];
        const say = (e, why) => out.push(`${why}: ${e.className || e.tagName} "${e.textContent.trim().slice(0, 30)}"`);
        for (const e of document.querySelectorAll(".trend-screen :is(button, h1, h2, h3, p, a, li), .hd-n, .hd-dates th")) {
          if (!e.getClientRects().length || e.closest("svg, .visually-hidden")) continue;
          if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline") say(e, "cut");
          if (!e.closest(".hd-scroll") && e.getBoundingClientRect().right > root.clientWidth + 1) say(e, "off the page");
        }
        return {page: root.scrollWidth - root.clientWidth, out};
      });
      expect(await look()).toEqual({page: 0, out: []});
      await page.locator(".hour-stops button").first().click();
      expect(await look()).toEqual({page: 0, out: []});
      // A stop's name keeps whole words: no line of it is a letter or two.
      const thin = await page.locator(".hour-stop-name").evaluateAll(ns => ns.filter(n => n.getBoundingClientRect().width < 100).length);
      expect(thin).toBe(0);
    });
  }

  test("the words of the two views and of the days' buttons stay readable under a pointer and with the focus", async ({page}) => {
    await page.setViewportSize({width: 768, height: 900});
    await fourWeeks(page);
    await open(page, "ontime");
    await page.addStyleTag({content: "* { transition: none !important; }"});
    const ratio = b => b.evaluate(e => {
      const ctx = Object.assign(document.createElement("canvas"), {width: 1, height: 1}).getContext("2d", {willReadFrequently: true});
      const lum = c => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = getComputedStyle(document.body).backgroundColor; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
      const s = getComputedStyle(e), [x, y] = [lum(s.color), lum(s.backgroundColor)].sort((a, b) => b - a);
      return (x + .05) / (y + .05);
    });
    for (const name of ["Late departures", "Share on time", "Earlier"]) {
      const b = page.getByRole("button", {name, exact: true});
      await b.click();
      await b.hover();
      expect(await ratio(b), `${name}, pressed and pointed at`).toBeGreaterThanOrEqual(4.5);
      await page.mouse.move(0, 0);
      await b.focus();
      expect(await ratio(b), `${name}, with the focus`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("the page does not scroll sideways, and the open hour fits", async ({page}) => {
    await open(page, "ontime", {query: `?day=${worst.d}&hour=${worst.hr}`});
    await expect(page.locator("#hour-panel .ov-mark").first()).toBeAttached();
    for (const width of [320, 390, 576, 768, 992, 1100, 1440, 1920]) {
      await page.setViewportSize({width, height: 900});
      await page.waitForTimeout(100);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${width}px`).toBeLessThanOrEqual(1);
    }
  });
});
