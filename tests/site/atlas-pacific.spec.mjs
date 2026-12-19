// The Pacific clock on the Replay page and in its view (Service Atlas P2, F2;
// handoff section 20, "F2 clock scope").
//
// A replay day counts real seconds from Pacific midnight. Every label is the
// Pacific wall clock of the day it belongs to: on November 1, 2026 (the clocks
// go back at 2 AM) 28,800 seconds is 7 AM, and 1:30 AM happens twice; on
// March 14, 2027 (they go forward) 28,800 seconds is 9 AM. The page starts at
// 8 AM Pacific: 32,400 seconds on November 1, 25,200 on March 14, 28,800 on
// any other day. Seconds in the address, the slider and the sampling of a bus
// are never shifted. These tests serve made-up replay days for those dates.
import {expect, expectClean, open, test} from "./fixtures.mjs";

const FALL = "2026-11-01", SPRING = "2027-03-14", PLAIN = "2026-12-10";
// One bus that reports once a minute from midnight to 25 hours later, on one trip.
function day(date) {
  const n = 1501;
  return {service_date: date, scale: 100000, trips: [{trip_id: "X1", route_id: "R1", timed: []}],
    buses: [{bus: "D1", t: [0, ...Array(n - 1).fill(60)], lat: [4820000, ...Array(n - 1).fill(0)], lon: [-12268000, ...Array(n - 1).fill(0)], trips: [[0, 0]]}]};
}
async function serveDays(page) {
  await page.route(/\/data\/views\/replay\/[^/?]+\.json(\?.*)?$/, route => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    if (name === "index.json") return route.fulfill({json: {days: [FALL, SPRING, PLAIN]}});
    const d = name.replace(".json", "");
    return [FALL, SPRING, PLAIN].includes(d) ? route.fulfill({json: day(d)}) : route.fulfill({status: 404, body: ""});
  });
}
const desk = info => !info.project.name.startsWith("phone");
const atlasState = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.state());
async function atlasReady(page) {
  await page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null, null, {timeout: 60_000});
  await expect(page.locator(".atlas-loading")).toHaveCount(0);
}
const atlasClock = page => page.evaluate(() => {
  const c = document.querySelector(".atlas-root .atlas-clock");
  return c ? c.textContent.replace(/\s+/g, " ").trim() : null;
});

test.describe("the Pacific clock (F2)", () => {
  test("the 2D page starts at 8 AM Pacific on each day, and names both 1:30 AMs of November 1", async ({page, problems}, info) => {
    test.skip(!desk(info), "the clock's words do not depend on the window");
    await serveDays(page);
    // A new page each time: a change of the part after "#" alone does not open another day.
    const at = async d => {
      await page.goto("about:blank");
      await open(page, "replay", {hash: `#${d}`});
      return page.evaluate(() => ({t: +document.getElementById("replay-clock").value, shown: document.querySelector(".replay-time").textContent,
        valuetext: document.getElementById("replay-clock").getAttribute("aria-valuetext")}));
    };
    expect(await at(FALL)).toEqual({t: 32400, shown: "8:00 AM", valuetext: "8:00 AM"});
    expect(await at(SPRING)).toEqual({t: 25200, shown: "8:00 AM", valuetext: "8:00 AM"});
    expect(await at(PLAIN)).toEqual({t: 28800, shown: "8:00 AM", valuetext: "8:00 AM"});
    // The same page, moved to a second by the view's hand-over: the label is that day's wall clock.
    await page.goto("about:blank");
    await open(page, "replay", {hash: `#${FALL}`});
    const seek = async t => page.evaluate(s => {
      const input = document.getElementById("replay-clock");
      input.dispatchEvent(new CustomEvent("replay:seek", {detail: s}));
      return {t: +input.value, shown: document.querySelector(".replay-time").textContent, summary: document.querySelector(".replay-summary")?.textContent ?? ""};
    }, t);
    // The list of buses under the map is filled a moment after the slider moves.
    const summary = () => page.evaluate(() => document.querySelector(".replay-summary")?.textContent ?? "");
    const first = await seek(5400);
    expect([first.t, first.shown]).toEqual([5400, "1:30 AM PDT"]);
    await expect.poll(summary).toContain("At 1:30 AM PDT on November 1, 2026");
    const second = await seek(9000);
    expect([second.t, second.shown]).toEqual([9000, "1:30 AM PST"]);
    await expect.poll(summary).toContain("At 1:30 AM PST on November 1, 2026");
    const noon = await seek(43200 + 3600);
    expect([noon.t, noon.shown]).toEqual([46800, "12:00 PM"]);
    // An ordinary day: noon and the next midnight (never "24:00" and never "12:00 PM" twice).
    await page.goto("about:blank");
    await open(page, "replay", {hash: `#${PLAIN}`});
    expect((await seek(43200)).shown).toBe("12:00 PM");
    expect((await seek(86400)).shown).toBe("12:00 AM");
    expect((await seek(86399)).shown).toBe("11:59:59 PM");
    // The keys move the slider by 20 seconds of the replay; the label follows the wall clock of November 1.
    await page.goto("about:blank");
    await open(page, "replay", {hash: `#${FALL}`});
    await seek(7180);
    await page.locator("#replay-clock").focus();
    await page.keyboard.press("ArrowRight");
    expect(await page.evaluate(() => [+document.getElementById("replay-clock").value, document.querySelector(".replay-time").textContent])).toEqual([7200, "1:00 AM PST"]);
    await expectClean(page, problems);
  });

  test("the view starts at 8 AM Pacific, keeps its second through Back, a change of drawing and lost graphics", async ({page, problems}, info) => {
    test.skip(!desk(info), "one window type is enough for the clock");
    test.setTimeout(120_000);
    await serveDays(page);
    await page.goto(`replay.html?view=flat#${FALL}`);
    await atlasReady(page);
    expect((await atlasState(page)).second).toBe(32400);
    expect(await atlasClock(page)).toBe("8:00:00 AM");
    await page.goto(`replay.html?view=flat&t=5400#${FALL}`);
    await atlasReady(page);
    expect([(await atlasState(page)).second, await atlasClock(page)]).toEqual([5400, "1:30:00 AM PDT"]);
    await page.goto(`replay.html?view=flat&t=9000#${FALL}`);
    await atlasReady(page);
    expect([(await atlasState(page)).second, await atlasClock(page)]).toEqual([9000, "1:30:00 AM PST"]);
    // Back: the earlier entry, its own second and its own label.
    await page.goBack();
    await atlasReady(page);
    await expect.poll(async () => [(await atlasState(page)).second, await atlasClock(page)]).toEqual([5400, "1:30:00 AM PDT"]);
    // Another way to draw: the same second, the same label.
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    await expect.poll(async () => (await atlasState(page)).kind, {timeout: 90_000}).toBe("3d");
    expect([(await atlasState(page)).second, await atlasClock(page)]).toEqual([5400, "1:30:00 AM PDT"]);
    expect(new URL(page.url()).searchParams.get("t")).toBe("5400");
    // The graphics go: the flat map, at the same second and label.
    await page.evaluate(() => document.querySelector(".atlas-root").atlas.loseContext());
    await expect.poll(async () => (await atlasState(page)).kind, {timeout: 60_000}).toBe("flat");
    expect([(await atlasState(page)).second, await atlasClock(page)]).toEqual([5400, "1:30:00 AM PDT"]);
    // March 14 and an ordinary day.
    await page.goto(`replay.html?view=flat#${SPRING}`);
    await atlasReady(page);
    expect([(await atlasState(page)).second, await atlasClock(page)]).toEqual([25200, "8:00:00 AM"]);
    await page.goto(`replay.html?view=flat#${PLAIN}`);
    await atlasReady(page);
    expect([(await atlasState(page)).second, await atlasClock(page)]).toEqual([28800, "8:00:00 AM"]);
    // Street map: the 2D page takes the same day and second, and says it in the same words.
    await page.goto(`replay.html?view=flat&t=9000#${FALL}`);
    await atlasReady(page);
    await page.locator(".atlas-exit").click();
    await expect(page.locator(".atlas-root")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => [+document.getElementById("replay-clock")?.value, document.querySelector(".replay-time")?.textContent])).toEqual([9000, "1:30 AM PST"]);
    // (The lost graphics, by design, log a warning; nothing else is said.)
    await expectClean(page, problems.filter(p => !/CONTEXT_LOST|context lost/i.test(p)));
  });

  test("an address with its own second keeps it: it is never moved to 8 AM", async ({page, problems}, info) => {
    test.skip(!desk(info), "one window type is enough");
    await serveDays(page);
    await page.goto(`replay.html?view=flat&t=40000#${FALL}`);
    await atlasReady(page);
    expect((await atlasState(page)).second).toBe(40000);
    expect(new URL(page.url()).searchParams.get("t")).toBe("40000");
    await expectClean(page, problems);
  });

  test("chart ticks and messages read each time on its own day", async ({page, problems}, info) => {
    test.skip(!desk(info), "one window type is enough");
    await open(page, "replay");
    const out = await page.evaluate(async () => {
      const t = await import(new URL("atlas/timeline.js", document.baseURI).href), host = await import(new URL("atlas/host.js", document.baseURI).href);
      const box = document.createElement("div");
      document.body.append(box);
      const ticks = date => { t.drawFleetChart(box, [[0, 1], [30000, 2]], {width: 600, min: 0, max: 30000, date}); return [...box.querySelectorAll("text")].map(n => n.textContent); };
      const places = date => { t.drawFleetChart(box, [[0, 1], [30000, 2]], {width: 600, min: 0, max: 30000, date}); return [...box.querySelectorAll("text")].map(n => +n.getAttribute("x")); };
      const fall = ticks("2026-11-01"), spring = ticks("2027-03-14"), plain = ticks("2026-12-10"), fallAt = places("2026-11-01"), plainAt = places("2026-12-10");
      const words = host.report({opened: true, day: "2026-11-01", t: 5400, restored: false, days: ["2026-12-10"], shown: {day: "2026-12-10", t: 28800}});
      box.remove();
      return {fall, spring, plain, words, fallAt, plainAt};
    });
    expect(out.fall).toEqual(["12:00am", "2:00am", "4:00am", "6:00am"]);
    // March 14: 2 AM does not happen, so the next whole two hours on the wall clock is 4 AM.
    expect(out.spring).toEqual(["12:00am", "4:00am", "6:00am", "8:00am"]);
    // November 1: the same names, an hour later along the line (28,800 seconds is 7 AM, so 8 AM is past the range).
    expect(out.plain).toEqual(["12:00am", "2:00am", "4:00am", "6:00am", "8:00am"]);
    expect(out.fallAt.slice(1).map(Math.round)).toEqual(out.plainAt.slice(1, 4).map(x => Math.round(x + (out.plainAt[1] - out.plainAt[0]) / 2)));
    expect(out.words.fixed).toContain("You were viewing November 1, 2026 at 1:30 AM PDT.");
    expect(out.words.now).toBe("The replay now shows December 10, 2026 at 8:00 AM.");
    await expectClean(page, problems);
  });

  test("the frozen trip story of December 14 still opens at 9:22:49", async ({page, problems}, info) => {
    test.skip(!desk(info), "one window type is enough");
    await page.goto("replay.html?story=2026-12-14-1155179");
    await atlasReady(page);
    expect((await atlasState(page)).second).toBe(33769);
    await expect(page.locator(".atlas-sum-clock")).toHaveText("9:22 am");
    await expect(page.locator(".atlas-sum-clock")).toHaveAttribute("aria-label", /^9:22:49 AM, estimated from GPS/);
    await expectClean(page, problems);
  });
});
