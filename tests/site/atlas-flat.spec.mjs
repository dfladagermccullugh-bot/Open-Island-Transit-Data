// The flat relief map of the Replay page's view (site/atlas/relief.js), the
// trip story beside it, and the 3D model next to it (Service Atlas P2).
//
// A trip story opens on the flat map: no WebGL, none of the 3D model's
// library or terrain. The 3D model is one press away. Both draw the same
// buses at the same places at the same second, and the clock, the evidence
// and the address do not change when the way to draw does.
//
// The approved tests of the 3D view itself are in atlas.spec.mjs, and run
// with the flat map switched off. The tests here run with it on.
import fs from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {gzipSync} from "node:zlib";
import {expect, expectClean, open, test} from "./fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const STORY = "2026-12-14-1155179";
const story = JSON.parse(fs.readFileSync(path.resolve(here, "../../site/atlas/stories", `${STORY}.json`), "utf8"));
const relief = JSON.parse(fs.readFileSync(path.resolve(here, "../../site/vendor/atlas-relief-1/relief.json"), "utf8"));
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

// The story's timed stops, as the published records have them.
const STOPS = story.trip.stops.filter(s => s.timepoint && s.observed_s != null);
const at = id => STOPS.find(s => s.stop_id === id);
const CLINTON = at("178409").observed_s, COUPEVILLE = at("178316").observed_s, ARNOLD = at("178197").observed_s, HARBOR = at("178398").observed_s;
const short = s => story.short_names?.[s.stop_id] ?? s.name;
const MODEL = /\/vendor\/(three-|atlas-geo-)|\/atlas\/scene\.js/;
const clock = (t, sec = true) => `${(Math.floor(t / 3600) + 11) % 12 + 1}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}${sec ? `:${String(t % 60).padStart(2, "0")}` : ""}`;
const ampm = t => (t >= 43200 ? "PM" : "AM");
// The same projection as site/atlas/project.js, written a second time.
function project(lon, lat) {
  const W = 2048, {center, zoom_units: zoom, size} = relief.projection;
  const merc = (lo, la) => [(180 + lo) / 360 * W, (1 - Math.asinh(Math.tan(la * Math.PI / 180)) / Math.PI) * (W / 2)];
  const [cx, cy] = merc(center[0], center[1]), [x, y] = merc(lon, lat), k = zoom / W * 360;
  return [(x - cx) * k + size[0] / 2, (y - cy) * k + size[1] / 2];
}
// How far a stop is from the limit, in the words the rail uses. Written
// here a second time, from the on-time rule: 1 minute early to 5 minutes late.
function margin(s) {
  const d = s.deviation_s, words = n => (n < 60 ? `${Math.round(n)} seconds` : `${Math.floor(n / 60)} min ${Math.round(n) % 60} sec`);
  if (s.result === "late") return `${words(d - 300)} past the 5-minute limit`;
  if (s.result === "on_time" && d >= 0) return `${words(300 - d)} inside the 5-minute limit`;
  throw new Error(`no words for ${s.result} ${d}`);
}

const root = page => page.locator(".atlas-root");
const state = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.state());
const info = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.info());
const key = (page, k) => page.locator(`.atlas-root [data-key="${k}"]`);
const isPhone = info_ => info_.project.name.startsWith("phone");
async function ready(page) {
  await page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null, null, {timeout: 90_000});
  await expect(page.locator(".atlas-loading")).toHaveCount(0);
  await page.evaluate(() => document.querySelector(".atlas-root").atlas.idle());
}
// The expanded story on the flat map, by its own address. (A plain story
// address opens the story's short opening screen: atlas-summary.spec.mjs.)
async function openStory(page, extra = "") {
  await page.goto(`replay.html?story=${STORY}${/&view=/.test(extra) ? "" : "&view=flat"}${extra}`);
  await ready(page);
}
const noWebGL = page => page.addInitScript(() => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/i.test(kind) ? null : real.call(this, kind, ...rest); };
});
const flatOff = page => page.route("**/replay.html*", async route => {
  const response = await route.fetch();
  const html = await response.text();
  expect(html).toContain("window.OITD_ATLAS_FLAT = true;");
  await route.fulfill({response, body: html.replace("window.OITD_ATLAS_FLAT = true;", "window.OITD_ATLAS_FLAT = false;")});
});
// Wait until the view draws in one way.
const kind = (page, k) => expect.poll(async () => (await state(page)).kind, {timeout: 90_000}).toBe(k);
const second = (page, t) => expect.poll(async () => (await state(page)).second).toBe(t);
const closed = async page => {
  await expect(root(page)).toHaveCount(0);
  expect(await page.evaluate(() => ({canvases: document.querySelectorAll("canvas.atlas-canvas").length, open: document.documentElement.classList.contains("atlas-open"),
    inert: [...document.body.children].filter(n => n.inert).length}))).toEqual({canvases: 0, open: false, inert: 0});
};
// Go to a timed stop by its target on the map: at a desk its own target, on a
// phone its own target or the list of the group it shares one with.
async function pickOnMap(page, seq, phone) {
  const own = page.locator(`.atlas-handle[data-stop="${seq}"]`);
  if (!phone || await own.isVisible()) return own.click();
  const group = (await page.evaluate(() => document.querySelector(".atlas-root").atlas.stops())).find(s => s.seq === seq).group;
  expect(group, `stop ${seq} has a target of its own or shares one`).not.toBeNull();
  const name = short(STOPS.find(s => s.stop_sequence === seq));
  await page.locator(".atlas-handle.atlas-group").filter({has: page.locator(`xpath=self::*[contains(@aria-label, "${name}")]`)}).first().click();
  await page.locator(".atlas-chooser button").filter({hasText: name}).first().click();
}

test.describe("the flat map", () => {
  test.describe.configure({timeout: 120_000});

  // --- what it loads ---------------------------------------------------------------------

  test("the story's address for the flat map opens the flat map, and nothing of the 3D model is asked for", async ({page, problems}, testInfo) => {
    const asked = [];
    page.on("request", r => { if (MODEL.test(r.url())) asked.push(r.url()); });
    await openStory(page, `&t=${COUPEVILLE}`);
    expect(await state(page)).toMatchObject({mode: "story", kind: "flat", second: COUPEVILLE, layout: isPhone(testInfo) ? "rail-phone" : "rail-desk", cam: "overview", chapter: 2});
    await expect(page.locator("canvas.atlas-canvas.atlas-flat")).toHaveCount(1);
    expect((await info(page)).picture).toBe(isPhone(testInfo) ? "relief-1280.webp" : "relief-1920.webp");
    // The address names the way to draw: a plain story address is the story's opening screen (atlas-summary.spec.mjs).
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&view=flat&t=${COUPEVILLE}&cam=overview$`));
    await expect(page.locator(".atlas-exit")).toHaveText("Street map");
    expect(asked, "the 3D model's library, code and terrain").toEqual([]);
    await expectClean(page, problems);
  });

  test("the first opening of a story on the flat map: what it loads, by kind", async ({page, problems}, testInfo) => {
    await open(page, "replay");
    const seen = [];
    page.on("response", r => seen.push(r));
    // By the expanded story's own address, as a link to it does (the page's own handler for an address that asks for the view).
    await page.evaluate(id => { history.pushState(null, "", `replay.html?story=${id}&view=flat`); dispatchEvent(new PopStateEvent("popstate")); }, STORY);
    await ready(page);
    expect((await state(page)).kind).toBe("flat");
    await page.waitForLoadState("networkidle");
    const kinds = {script: [], style: [], picture: [], data: [], font: [], icon: [], other: []};
    for (const r of seen) {
      const file = new URL(r.url()).pathname, body = await r.body().catch(() => Buffer.alloc(0));
      const packed = /\.(jpg|png|webp|woff2)$/.test(file) ? body.length : gzipSync(body).length;
      const k = /\.webp$/.test(file) ? "picture" : /\.woff2$/.test(file) ? "font" : /\.css$/.test(file) ? "style" : /\.m?js$/.test(file) ? "script"
        : /\/data\/|\/atlas\/stories\/|relief\.json$/.test(file) ? "data" : /\/favicon(-32)?\.(svg|png)$/.test(file) ? "icon" : "other";
      kinds[k].push([file.split("/").slice(-2).join("/"), packed]);
    }
    const total = k => kinds[k].reduce((n, r) => n + r[1], 0), kb = n => `${(n / 1024).toFixed(0)} KB`;
    const all = Object.keys(kinds).reduce((n, k) => n + total(k), 0);
    const report = Object.keys(kinds).map(k => `${k} ${kb(total(k))} (${kinds[k].map(r => `${r[0]} ${kb(r[1])}`).join(", ") || "none"})`).join("\n  ");
    console.log(`first opening of the flat story, ${testInfo.project.name}:\n  ${report}\n  all ${kb(all)}`);
    testInfo.annotations.push({type: "bytes", description: `${report}\n  all ${kb(all)}`});
    // Limits (KB as sent). A phone takes the smaller picture.
    const phone = isPhone(testInfo);
    expect(all / 1024, "everything").toBeLessThanOrEqual(phone ? 350 : 500);
    expect(total("script") / 1024, "JavaScript").toBeLessThanOrEqual(60);
    expect(total("picture") / 1024, "the relief picture").toBeLessThanOrEqual(phone ? 160 : 300);
    expect(kinds.picture.map(r => r[0])).toEqual([`atlas-relief-1/${phone ? "relief-1280.webp" : "relief-1920.webp"}`]);
    expect(total("font") / 1024, "fonts").toBeLessThanOrEqual(100);
    expect(total("style") / 1024, "styles").toBeLessThanOrEqual(14);
    expect(kinds.other.map(r => r[0]), "anything else").toEqual([]);
    expect([...kinds.script, ...kinds.data, ...kinds.picture].some(r => /three-|atlas-geo-|scene\.js/.test(r[0])), "nothing of the 3D model").toBe(false);
    expect([...kinds.script, ...kinds.style, ...kinds.picture].some(r => /summary\.|front-/.test(r[0])), "nothing of the story's opening screen").toBe(false);
    await expectClean(page, problems);
  });

  test("from the opening screen to the full replay: what the step adds", async ({page, problems}, testInfo) => {
    await open(page, "replay");
    await page.locator("#atlas-story").click();
    await ready(page);
    await page.waitForLoadState("networkidle");
    const seen = [];
    page.on("response", r => seen.push(r));
    await page.evaluate(() => document.querySelector(".atlas-root [data-key='sum-clock']").click());
    const phone = isPhone(testInfo);
    if (phone) { await page.locator('dialog.atlas-evidence button[aria-label="Close"]').click(); await key(page, "sum-full").click(); } else await key(page, "expand-flat").click();
    await kind(page, "flat");
    await page.waitForLoadState("networkidle");
    const files = [];
    for (const r of seen) { const file = new URL(r.url()).pathname, body = await r.body().catch(() => Buffer.alloc(0)); files.push([file.split("/").slice(-2).join("/"), /\.(webp|woff2)$/.test(file) ? body.length : gzipSync(body).length]); }
    const total = files.reduce((n, r) => n + r[1], 0);
    console.log(`from the opening screen to the full replay, ${testInfo.project.name}: ${files.map(r => `${r[0]} ${(r[1] / 1024).toFixed(0)} KB`).join(", ")}; all ${(total / 1024).toFixed(0)} KB`);
    testInfo.annotations.push({type: "bytes", description: files.map(r => `${r[0]} ${(r[1] / 1024).toFixed(0)} KB`).join(", ")});
    // The expanded map's picture, the typefaces it adds, the live stop tables' index, and no code: the view's code is there already.
    expect(files.filter(r => /\.m?js$/.test(r[0])).map(r => r[0]), "no more code").toEqual([]);
    expect(files.filter(r => /\.webp$/.test(r[0])).map(r => r[0])).toEqual([`atlas-relief-1/${phone ? "relief-1280.webp" : "relief-1920.webp"}`]);
    expect(total / 1024, "everything the step adds").toBeLessThanOrEqual(phone ? 230 : 370);
    expect(files.some(r => /three-|atlas-geo-|scene\.js/.test(r[0])), "nothing of the 3D model").toBe(false);
    await expectClean(page, problems);
  });

  test("with the flat map switched off, a story opens in the 3D model and the page is the page of before", async ({page, problems}) => {
    await flatOff(page);
    const asked = [];
    page.on("request", r => { if (/atlas-relief-/.test(r.url())) asked.push(r.url()); });
    await open(page, "replay", {query: "?view=flat&t=28800"});
    // view=flat asks for nothing: the 2D page, with the help line of before.
    await closed(page);
    await expect(page.locator("#atlas-help")).toHaveText("The 3D view shows the same buses on a model of the islands. It loads about 3.4 MB when you open it.");
    await page.locator("#atlas-story").click();
    await ready(page);
    expect(await state(page)).toMatchObject({mode: "story", kind: "3d", layout: "float"});
    await expect(page.locator(".atlas-kinds")).toBeHidden();
    await expect(page.locator(".atlas-exit")).toHaveAttribute("aria-label", "2D view: back to the flat replay");
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&t=${CLINTON}&cam=follow$`));
    expect(asked, "the flat map's picture").toEqual([]);
    await expectClean(page, problems);
  });

  // --- the story beside the map ------------------------------------------------------------

  test("the rail says what the records say at each of the ten timed stops", async ({page, problems}) => {
    await openStory(page);
    for (const s of STOPS) {
      await page.evaluate(t => { const u = new URL(location.href); u.searchParams.set("t", t); history.pushState({atlas: true}, "", u); dispatchEvent(new PopStateEvent("popstate")); }, s.observed_s);
      await second(page, s.observed_s);
      const now = page.locator(".atlas-slot-now");
      await expect(now.locator(".atlas-place")).toHaveText(short(s));
      await expect(now.locator(".atlas-status")).toHaveText(s.result === "late" ? "Late" : "On time");
      await expect(now.locator(".atlas-margin")).toHaveText(margin(s));
      await expect(now.locator(".atlas-sentence")).toContainText(`${(s.deviation_s / 60).toFixed(1)} min behind`);
      await expect(now.locator(".atlas-exact")).toHaveText(`${clock(s.observed_s)} ${ampm(s.observed_s)}`);
      await expect(page.locator(".atlas-clock-time")).toHaveText(clock(s.observed_s));
    }
    await expect(page.locator(".atlas-slot-head h1")).toHaveText("The 8:35 from Clinton");
    await expectClean(page, problems);
  });

  test("Coupeville: the status says how close it was, and the next stop is named without its result", async ({page, problems}, testInfo) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    const now = page.locator(".atlas-slot-now");
    await expect(now.locator(".atlas-status")).toHaveText("On time");
    await expect(now.locator(".atlas-margin")).toHaveText("11 seconds inside the 5-minute limit");
    // The margin sits beside the status, on its line.
    const [pill, words] = await Promise.all([now.locator(".atlas-status").boundingBox(), now.locator(".atlas-margin").boundingBox()]);
    expect(Math.abs((pill.y + pill.height / 2) - (words.y + words.height / 2))).toBeLessThan(6);
    expect(words.x).toBeGreaterThan(pill.x + pill.width);
    if (!isPhone(testInfo)) {
      await expect(key(page, "next-stop")).toHaveText("Next timed stop: Arnold Road, scheduled 9:32 AM →");
      expect(await now.innerText()).not.toMatch(/late/i);
      await key(page, "next-stop").click();
      await second(page, ARNOLD);
      await expect(now.locator(".atlas-status")).toHaveText("Late");
      await expect(now.locator(".atlas-margin")).toHaveText("2 min 45 sec past the 5-minute limit");
    }
    await expectClean(page, problems);
  });

  test("picking Arnold Road on the map moves the chart's cursor, the map's mark and the status in one step", async ({page, problems}, testInfo) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    await pickOnMap(page, 54, isPhone(testInfo));
    // One reading, one frame after the press: the clock, the slider, the status and the map agree.
    const seen = await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => {
      const r = document.querySelector(".atlas-root"), a = r.atlas, s = a.state();
      done({second: s.second, slider: +r.querySelector(".atlas-range").value, status: r.querySelector(".atlas-slot-now .atlas-status").textContent,
        place: r.querySelector(".atlas-slot-now .atlas-place").textContent, here: r.querySelector(".atlas-tag.atlas-here")?.textContent ?? null,
        scrub: r.querySelector(".atlas-scrub").style.left, bus: a.bus().p, stops: a.stops()});
    }))));
    expect(seen).toMatchObject({second: ARNOLD, slider: ARNOLD, status: "Late", place: "Arnold Road"});
    if (!isPhone(testInfo)) expect(seen.here).toBe("Arnold Road");
    // The bus mark is at the stop (the record's second is when it left).
    const arnold = seen.stops.find(s => s.seq === 54);
    const bus = await page.evaluate(p => document.querySelector(".atlas-root").atlas.screen(p[0], p[1]), seen.bus);
    expect(Math.hypot(bus[0] - arnold.at[0], bus[1] - arnold.at[1])).toBeLessThan(24);
    await expect(page).toHaveURL(new RegExp(`t=${ARNOLD}&`));
    await expectClean(page, problems);
  });

  test("the chapters, the three places, Back and Forward", async ({page, problems}) => {
    await openStory(page);
    expect(await state(page)).toMatchObject({chapter: 0, second: story.chapters[0].at_s});
    for (let j = 1; j < story.chapters.length; j++) {
      await key(page, "chapter").click();
      await second(page, story.chapters[j].at_s);
      await expect(page.locator(".atlas-slot-body .atlas-chapter-title, .atlas-storybox .atlas-chapter-title").first()).toHaveText(story.chapters[j].title);
    }
    await expect(key(page, "chapter")).toHaveText("Start again");
    await key(page, `go-${at("178316").stop_id}`).click();
    await second(page, COUPEVILLE);
    await expect(key(page, `go-${at("178316").stop_id}`)).toHaveAttribute("aria-current", "true");
    // The address follows; a reload shows the same moment.
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&view=flat&t=${COUPEVILLE}&cam=overview$`));
    await page.reload();
    await ready(page);
    expect(await state(page)).toMatchObject({kind: "flat", second: COUPEVILLE, chapter: 2});
    await expectClean(page, problems);
  });

  test("the whole second: one second before Arnold Road the story still says Coupeville", async ({page, problems}) => {
    await openStory(page, `&t=${ARNOLD - 1}`);
    await expect(page.locator(".atlas-slot-now .atlas-place")).toHaveText("Coupeville P&R");
    await expect(page.locator(".atlas-slot-now .atlas-status")).toHaveText("On time");
    await expect(page.locator(".atlas-clock-time")).toHaveText(clock(ARNOLD - 1));
    await page.locator(".atlas-transport button[aria-label='Next stop']").click();
    await second(page, ARNOLD);
    await expect(page.locator(".atlas-slot-now .atlas-status")).toHaveText("Late");
    // An address with a part of a second asks for its whole second.
    await openStory(page, `&t=${ARNOLD - 0.04}`);
    expect((await state(page)).second).toBe(ARNOLD - 1);
    await expect(page.locator(".atlas-slot-now .atlas-status")).toHaveText("On time");
    await expectClean(page, problems);
  });

  test("trip evidence from the story: Close goes one step back, and Show on the map is one step", async ({page, problems}, testInfo) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    const before = page.url();
    await key(page, "evidence").first().click();
    const sheet = page.locator("dialog.atlas-evidence");
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/evidence=44$/);
    await expect(sheet.locator("tr.on th")).toContainText("44. Coupeville Park & Ride");
    await expect(sheet.locator("tbody tr")).toHaveCount(story.trip.stops.filter(s => s.timepoint).length);
    await sheet.locator('button[aria-label="Close"]').click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(before);
    expect(await state(page)).toMatchObject({second: COUPEVILLE, evidence: null, stepping: false, kind: "flat"});
    // Show on the map: one new step; Back returns to the evidence.
    await key(page, "evidence").first().click();
    await sheet.locator('tr[data-seq="54"] button').click();
    await expect(sheet).toBeHidden();
    await second(page, ARNOLD);
    await expect(page.locator(".atlas-slot-now .atlas-place")).toHaveText("Arnold Road");
    if (isPhone(testInfo)) expect(await page.evaluate(() => document.querySelector(".atlas-root").scrollTop), "the map and the stop are in view again").toBe(0);
    await page.goBack();
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/evidence=44$/);
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(before);
    await expectClean(page, problems);
  });

  test("after the story's day has left the replay, the story still opens, and the fleet says the day is gone", async ({page, problems}, testInfo) => {
    // The fixture's replay has only November days: December 14 is not one of them.
    await openStory(page, `&t=${COUPEVILLE}`);
    await expect(page.locator(".atlas-slot-now .atlas-place")).toHaveText("Coupeville P&R");
    if (isPhone(testInfo)) await page.locator(".atlas-modes").scrollIntoViewIfNeeded();
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    await expect.poll(async () => (await state(page)).mode).toBe("fleet");
    expect(await state(page)).toMatchObject({kind: "flat", layout: "float", wanted: "2026-12-14", buses: []});
    await expect(page.locator(".atlas-panel h1")).toHaveText("No fleet replay for December 14, 2026");
    await expect(page).toHaveURL(new RegExp(`view=flat&t=${COUPEVILLE}&bus=127&cam=overview#2026-12-14$`));
    await page.goBack();
    await expect.poll(async () => (await state(page)).mode).toBe("story");
    expect(await state(page)).toMatchObject({kind: "flat", second: COUPEVILLE});
    await expectClean(page, problems);
  });

  test("Cancel while the map's picture is on its way leaves nothing behind", async ({page, problems}) => {
    let release;
    const held = new Promise(r => { release = r; });
    await page.route("**/atlas-relief-1/*.webp", async route => { await held; await route.continue(); });
    await open(page, "replay");
    const before = page.url();
    await page.locator("#atlas-story").click();
    const cancel = page.locator(".atlas-loading .atlas-cancel");
    await expect(cancel).toBeFocused();
    await expect(page.locator('.atlas-loading [role="status"]')).toHaveText("Loading the map…");
    await cancel.click();
    await closed(page);
    await expect(page).toHaveURL(before);
    await expect(page.locator("#atlas-story")).toBeFocused();
    release();
    await page.waitForTimeout(400);
    await closed(page);
    await expect(page).toHaveURL(before);
    // And it opens the next time (the story's link opens its opening screen).
    await page.locator("#atlas-story").click();
    await ready(page);
    expect((await state(page)).kind).toBe("summary");
    await expectClean(page, problems);
  });

  // --- no WebGL ------------------------------------------------------------------------------

  test("a browser without WebGL 2 gets the whole story: six chapters, ten stops, the evidence", async ({page, problems}, testInfo) => {
    await noWebGL(page);
    const asked = [];
    page.on("request", r => { if (MODEL.test(r.url())) asked.push(r.url()); });
    // Even an address that names the 3D model shows the story, on the flat map, and says why.
    await openStory(page, `&view=3d&t=${CLINTON}`);
    expect(await state(page)).toMatchObject({kind: "flat", mode: "story", second: CLINTON});
    await expect(page.locator(".atlas-note")).toHaveText("This browser cannot draw the 3D model (it needs WebGL 2). The story is on the flat map.");
    for (let j = 1; j < story.chapters.length; j++) {
      await key(page, "chapter").click();
      await second(page, story.chapters[j].at_s);
    }
    await expect(page.locator(".atlas-slot-now .atlas-place")).toHaveText("Harbor Station");
    await expect(page.locator(".atlas-slot-now .atlas-margin")).toHaveText("3 min 47 sec past the 5-minute limit");
    await key(page, "list").first().click();
    await expect(page.locator(".atlas-list .atlas-line")).toHaveCount(STOPS.length);
    await page.locator('.atlas-list [data-key="stop-44"]').click();
    await second(page, COUPEVILLE);
    await key(page, "evidence").first().click();
    await expect(page.locator("dialog.atlas-evidence tbody tr")).toHaveCount(story.trip.stops.filter(s => s.timepoint).length);
    await page.locator('dialog.atlas-evidence button[aria-label="Close"]').click();
    // The 3D model is offered as something this browser cannot do, with the reason.
    if (isPhone(testInfo)) {
      await expect(key(page, "to-3d")).toHaveAttribute("aria-disabled", "true");
      await expect(key(page, "to-3d")).toContainText("not in this browser");
    } else {
      const model = page.locator('.atlas-kinds [data-kind="3d"]');
      await expect(model).toHaveAttribute("aria-disabled", "true");
      await expect(page.locator("#atlas-kind-help")).toHaveText("This browser cannot draw the 3D model (it needs WebGL 2).");
      // It can be reached and pressed; it then says why it does nothing.
      await model.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".atlas-note")).toHaveText("This browser cannot draw the 3D model (it needs WebGL 2).");
    }
    expect((await state(page)).kind).toBe("flat");
    expect(asked, "nothing of the 3D model is fetched for a browser that cannot use it").toEqual([]);
    await expectClean(page, problems);
  });

  test("without WebGL, the fleet's 3D address goes back to the street map and says why, as before", async ({page, problems}) => {
    await noWebGL(page);
    await open(page, "replay", {query: "?view=3d&t=28800"});
    await closed(page);
    await expect(page.locator("#atlas-help")).toContainText("This browser cannot draw the 3D view (it needs WebGL 2).");
    await expect(page).not.toHaveURL(/view=3d/);
    await expectClean(page, problems);
  });

  // --- flat map and 3D model -------------------------------------------------------------------

  test("to the 3D model and back: the second, the chapter, the evidence and the address stay", async ({page, problems}, testInfo) => {
    await openStory(page, `&t=${ARNOLD}`);
    const toModel = async () => {
      if (isPhone(testInfo) && (await state(page)).layout === "rail-phone") { await key(page, "to-3d").scrollIntoViewIfNeeded(); await expect(key(page, "to-3d")).toContainText("about 3.3 MB"); await key(page, "to-3d").click(); }
      else await page.locator('.atlas-kinds [data-kind="3d"]').click();
    };
    await toModel();
    await kind(page, "3d");
    expect(await state(page)).toMatchObject({mode: "story", second: ARNOLD, chapter: 3, layout: "float"});
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&view=3d&t=${ARNOLD}&cam=overview$`));
    await expect(page.locator(".atlas-kinds [data-kind='3d']")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".atlas-scale")).toBeHidden();
    // In the 3D model: open the evidence, then go back to the flat map with it open.
    const fold = page.locator(".atlas-panel .atlas-fold");
    if (await fold.isVisible() && await fold.getAttribute("aria-expanded") === "false") await fold.click();
    await key(page, "evidence").click();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await page.locator('dialog.atlas-evidence button[aria-label="Close"]').click();
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&view=3d&t=${ARNOLD}&cam=overview$`));
    // On a phone the open panel covers the map's controls, as before: it is folded first.
    if (await fold.isVisible() && await fold.getAttribute("aria-expanded") === "true") await fold.click();
    await page.locator('.atlas-kinds [data-kind="flat"]').click();
    await kind(page, "flat");
    expect(await state(page)).toMatchObject({mode: "story", second: ARNOLD, chapter: 3, layout: isPhone(testInfo) ? "rail-phone" : "rail-desk"});
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&view=flat&t=${ARNOLD}&cam=overview$`));
    await expect(page.locator(".atlas-slot-now .atlas-place")).toHaveText("Arnold Road");
    await expect(page.locator("canvas.atlas-canvas")).toHaveCount(1);
    // A reload of the 3D address opens the 3D model (the address names it).
    await openStory(page, `&view=3d&t=${ARNOLD}`);
    expect(await state(page)).toMatchObject({kind: "3d", second: ARNOLD});
    await expectClean(page, problems);
  });

  test("the bus is at the same place on the flat map and in the 3D model, at four seconds of the story and in the fleet", async ({page, problems}) => {
    const places = {};
    for (const view of ["flat", "3d"]) {
      for (const t of [CLINTON + 37, COUPEVILLE, ARNOLD - 211, HARBOR - 5]) {
        await openStory(page, `&view=${view}&t=${t}`);
        expect((await state(page)).kind).toBe(view);
        (places[t] ??= {})[view] = await page.evaluate(() => document.querySelector(".atlas-root").atlas.bus());
      }
    }
    for (const [t, p] of Object.entries(places)) {
      expect(p.flat.p[0], `x at ${t}`).toBeCloseTo(p["3d"].p[0], 9);
      expect(p.flat.p[1], `z at ${t}`).toBeCloseTo(p["3d"].p[1], 9);
      expect(p.flat.along, `along the route at ${t}`).toBeCloseTo(p["3d"].along, 9);
    }
    // The fleet: the same buses, and the picked bus at the same place.
    const fleet = {};
    for (const view of ["flat", "3d"]) {
      await page.goto(`replay.html?view=${view}&t=30000#2026-11-20`);
      await ready(page);
      const s = await state(page);
      await page.goto(`replay.html?view=${view}&t=30000&bus=${s.buses[3]}#2026-11-20`);
      await ready(page);
      fleet[view] = {buses: (await state(page)).buses, bus: await page.evaluate(() => document.querySelector(".atlas-root").atlas.bus())};
      expect((await state(page)).kind).toBe(view);
    }
    expect(fleet.flat.buses).toEqual(fleet["3d"].buses);
    expect(fleet.flat.bus.p[0]).toBeCloseTo(fleet["3d"].bus.p[0], 9);
    expect(fleet.flat.bus.p[1]).toBeCloseTo(fleet["3d"].bus.p[1], 9);
    await expectClean(page, problems);
  });

  test("the 3D model's graphics fail: the view goes on with the flat map at the same moment", async ({page, problems}) => {
    await openStory(page, `&view=3d&t=${ARNOLD}`);
    expect((await state(page)).kind).toBe("3d");
    await page.evaluate(() => document.querySelector(".atlas-root").atlas.loseContext());
    await kind(page, "flat");
    expect(await state(page)).toMatchObject({mode: "story", second: ARNOLD, chapter: 3});
    await expect(page.locator(".atlas-note")).toHaveText("The 3D model stopped working. The view goes on with the flat map, at the same moment.");
    await expect(page.locator(".atlas-slot-now .atlas-place")).toHaveText("Arnold Road");
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&view=flat&t=${ARNOLD}&cam=`));
    await expect(root(page)).toHaveCount(1);
    // The story goes on: the next chapter works.
    await key(page, "chapter").click();
    await second(page, story.chapters[4].at_s);
    expect(problems.filter(p => !/Context Lost/i.test(p))).toEqual([]);
  });

  test("while the 3D model loads, the flat map stays; Cancel keeps it", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the switch on the map is the desk's; a phone's is checked in the phone tests");
    let release;
    const held = new Promise(r => { release = r; });
    await page.route("**/vendor/three-0.187.0/three.js*", async route => { await held; await route.continue(); });
    await openStory(page, `&t=${COUPEVILLE}`);
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    const note = page.locator(".atlas-note");
    await expect(note).toContainText("Loading the 3D model (about 3.3 MB)…");
    await expect(page.locator(".atlas-kinds")).toHaveAttribute("aria-busy", "true");
    // The story is still there and still works while the model is on its way.
    await key(page, "chapter").click();
    await second(page, story.chapters[3].at_s);
    await note.locator("button", {hasText: "Cancel"}).click();
    await expect(note).toBeHidden();
    await expect(page.locator('.atlas-kinds [data-kind="flat"]')).toBeFocused();
    release();
    await page.evaluate(() => document.querySelector(".atlas-root").atlas.idle());
    expect(await state(page)).toMatchObject({kind: "flat", second: story.chapters[3].at_s});
    await expect(page.locator("canvas.atlas-canvas")).toHaveCount(1);
    await expect(page).not.toHaveURL(/view=3d/);
    await expectClean(page, problems);
  });

  test("the 3D model cannot be loaded: the flat map stays and says so, and the next try asks again", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the switch on the map is the desk's");
    let fail = true, tries = 0;
    await page.route("**/atlas/scene.js*", route => { tries += 1; return fail ? route.abort() : route.continue(); });
    await openStory(page, `&t=${COUPEVILLE}`);
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    // The line now ends before its own "Try again" button (after the review of commits A to D): both are checked.
    await expect(page.locator(".atlas-note .atlas-note-text")).toHaveText("The 3D model could not be loaded. Check your connection.");
    await expect(page.locator(".atlas-note")).toHaveText("The 3D model could not be loaded. Check your connection. Try again");
    await expect(page.locator(".atlas-note").getByRole("button", {name: "Try again"})).toBeVisible();
    expect(await state(page)).toMatchObject({kind: "flat", second: COUPEVILLE});
    fail = false;
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    await kind(page, "3d");
    expect(tries).toBeGreaterThanOrEqual(2);
    expect(problems.filter(p => !/scene\.js|Failed to load resource|ERR_FAILED|could not be loaded/i.test(p))).toEqual([]);
  });

  test("start in 3D on this device: a plain link then opens the 3D model, and a link that names the flat map still opens the flat map", async ({page, problems}) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    await page.locator('.atlas-header button[aria-label="About this map"]').click();
    const box = page.locator("#atlas-start-3d");
    await expect(box).not.toBeChecked();
    await expect(page.locator('label[for="atlas-start-3d"]')).toContainText("Start trip stories in the 3D model on this device (it loads about 3.3 MB each time)");
    await box.check();
    await page.locator('.atlas-dialog[open] button[aria-label="Close"]').click();
    // This story, on the flat map, says so in its address.
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&view=flat&t=${COUPEVILLE}`));
    // A plain link (it names no way to draw) now opens the 3D model.
    const plain = async () => { await page.goto(`replay.html?story=${STORY}&t=${COUPEVILLE}`); await ready(page); };
    await plain();
    expect(await state(page)).toMatchObject({kind: "3d", second: COUPEVILLE});
    await expect(page).toHaveURL(new RegExp(`story=${STORY}&view=3d&t=${COUPEVILLE}`));
    await openStory(page, `&view=flat&t=${COUPEVILLE}`);
    expect((await state(page)).kind).toBe("flat");
    // Taking the choice back: a plain link opens the story's opening screen again.
    await page.locator('.atlas-header button[aria-label="About this map"]').click();
    await page.locator("#atlas-start-3d").uncheck();
    await page.locator('.atlas-dialog[open] button[aria-label="Close"]').click();
    await plain();
    expect((await state(page)).kind).toBe("summary");
    await expectClean(page, problems);
  });

  test("Back and Forward take the way to draw from each address", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the same code path on every screen; the 3D model is slow in the test browser");
    await openStory(page, `&t=${COUPEVILLE}`);
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    await expect.poll(async () => (await state(page)).mode).toBe("fleet");
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    await kind(page, "3d");
    await expect(page).toHaveURL(/view=3d&t=\d+&bus=127&cam=overview#2026-12-14$/);
    await page.goBack();
    await expect.poll(async () => (await state(page)).mode).toBe("story");
    await kind(page, "flat");
    expect(await state(page)).toMatchObject({second: COUPEVILLE, layout: "rail-desk"});
    await page.goForward();
    await expect.poll(async () => (await state(page)).mode).toBe("fleet");
    await kind(page, "3d");
    await expectClean(page, problems);
  });

  // --- the map itself -------------------------------------------------------------------------

  test("at 1440 by 960 the map is the reference design's: 840 wide from x = 600, to scale, each stop where the projection puts it", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the reference frame is the desk's");
    await page.setViewportSize({width: 1440, height: 960});
    await openStory(page, `&t=${COUPEVILLE}`);
    const box = await page.locator("canvas.atlas-flat").boundingBox();
    expect(box.x).toBe(600);
    expect(box.width).toBe(840);
    expect(box.height).toBeGreaterThanOrEqual(760);
    const i = await info(page);
    expect(i.k, "one pixel for one unit of the projection's window").toBeCloseTo(1, 3);
    const stops = await page.evaluate(() => document.querySelector(".atlas-root").atlas.stops());
    const dy = (box.height - 760) / 2;
    for (const s of STOPS) {
      const a = story.axis[s.stop_id], [x, z] = project(a.lon, a.lat), got = stops.find(o => o.seq === s.stop_sequence).at;
      expect(Math.abs(got[0] - x), `${s.name}: x`).toBeLessThanOrEqual(2);
      expect(Math.abs(got[1] - (z + dy)), `${s.name}: y`).toBeLessThanOrEqual(2);
    }
    // The scale bar is true: 10 km at this size.
    const mpu = 40_075_016.686 * Math.cos(relief.projection.center[1] * Math.PI / 180) / (2048 * (relief.projection.zoom_units / 2048 * 360));
    await expect(page.locator(".atlas-scale span")).toHaveText("10 km (6.2 mi)");
    const bar = await page.locator(".atlas-scale i").boundingBox();
    expect(Math.abs(bar.width - 10_000 / mpu)).toBeLessThanOrEqual(1.5);
    await expect(page.locator(".atlas-north")).toBeVisible();
    // Both ends of the trip are named, the stop the clock is at is named and marked, and the two islands.
    const names = await page.locator(".atlas-labels > *").allTextContents();
    for (const name of ["Clinton Ferry", "Harbor Station", "Coupeville P&R", "Whidbey", "Camano"]) expect(names, name).toContain(name);
    await expect(page.locator(".atlas-tag.atlas-here")).toHaveText("Coupeville P&R");
    // The chart is drawn at the size of its box: its first stop name starts at the rail's edge.
    const chart = await page.locator(".atlas-graph svg").evaluate(s => ({box: s.getBoundingClientRect().width, view: s.viewBox.baseVal.width, h: s.getBoundingClientRect().height, vh: s.viewBox.baseVal.height}));
    expect(Math.abs(chart.box - chart.view)).toBeLessThanOrEqual(1);
    expect(Math.abs(chart.h - chart.vh)).toBeLessThanOrEqual(1);
    expect(chart.h).toBeGreaterThanOrEqual(120);
    await expectClean(page, problems);
  });

  test("stops that are a few pixels apart each have a target: by pointer and by keyboard, and no stop is moved", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "a phone groups them: see the phone tests");
    await page.setViewportSize({width: 1440, height: 960});
    await openStory(page, `&t=${COUPEVILLE}`);
    const stops = await page.evaluate(() => document.querySelector(".atlas-root").atlas.stops());
    const of = seq => stops.find(s => s.seq === seq);
    // The stops are where they are: 7.8 pixels apart at Clinton, 11.3 at Oak Harbor.
    const gap = (a, b) => Math.hypot(of(a).at[0] - of(b).at[0], of(a).at[1] - of(b).at[1]);
    expect(gap(1, 2)).toBeCloseTo(7.81, 1);
    expect(gap(60, 65)).toBeCloseTo(11.25, 1);
    // Each of the ten has a target of at least 24 by 24 pixels, and no two targets overlap.
    const boxes = [];
    for (const s of STOPS) {
      const b = page.locator(`.atlas-handle[data-stop="${s.stop_sequence}"]`);
      await expect(b).toBeVisible();
      await expect(b).toHaveAttribute("aria-label", new RegExp(`^${short(s).replace(/[&]/g, ".")}, (departure|arrival) `));
      boxes.push(await b.boundingBox());
    }
    for (const b of boxes) { expect(b.width).toBeGreaterThanOrEqual(24); expect(b.height).toBeGreaterThanOrEqual(24); }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j], apart = a.x + a.width <= b.x + .5 || b.x + b.width <= a.x + .5 || a.y + a.height <= b.y + .5 || b.y + b.height <= a.y + .5;
      expect(apart, `the targets of stops ${STOPS[i].stop_sequence} and ${STOPS[j].stop_sequence} do not overlap`).toBe(true);
    }
    // A moved target has a line back to its stop.
    expect(await page.locator('.atlas-handle[data-stop="1"]').evaluate(n => n.classList.contains("moved") && parseFloat(n.firstChild.style.width) > 3)).toBe(true);
    // By pointer: each of the four crowded stops.
    for (const seq of [1, 2, 60, 65]) {
      await page.locator(`.atlas-handle[data-stop="${seq}"]`).click();
      await second(page, STOPS.find(s => s.stop_sequence === seq).observed_s);
    }
    // By keyboard: every target takes the focus and answers Enter.
    for (const seq of [2, 1, 65, 60]) {
      await page.locator(`.atlas-handle[data-stop="${seq}"]`).focus();
      await page.keyboard.press("Enter");
      await second(page, STOPS.find(s => s.stop_sequence === seq).observed_s);
    }
    await expectClean(page, problems);
  });

  test("names on the map do not cover each other, the bus or a control", async ({page, problems}, testInfo) => {
    for (const t of [CLINTON, COUPEVILLE, ARNOLD, HARBOR]) {
      await openStory(page, `&t=${t}`);
      const clash = await page.evaluate(() => {
        const r = document.querySelector(".atlas-root"), box = n => n.getBoundingClientRect();
        const hit = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        const tags = [...r.querySelectorAll(".atlas-labels > *")].map(n => ({name: n.textContent, b: box(n)}));
        const fixed = [...r.querySelectorAll(".atlas-stage > .atlas-tools, .atlas-stage > .atlas-cams, .atlas-stage > .atlas-modes, .atlas-stage > .atlas-legend, .atlas-stage > .atlas-scale")]
          .filter(n => n.offsetParent !== null).map(n => ({name: n.className, b: box(n)}));
        const out = [];
        tags.forEach((a, i) => { tags.slice(i + 1).forEach(b => { if (hit(a.b, b.b)) out.push(`${a.name} / ${b.name}`); }); fixed.forEach(f => { if (hit(a.b, f.b)) out.push(`${a.name} / ${f.name}`); }); });
        const stage = box(r.querySelector(".atlas-stage"));
        for (const a of tags) if (a.b.left < stage.left - 1 || a.b.right > stage.right + 1 || a.b.top < stage.top - 1 || a.b.bottom > stage.bottom + 1) out.push(`${a.name} leaves the map`);
        return {out, n: tags.length};
      });
      expect(clash.out, `at ${t}`).toEqual([]);
      expect(clash.n, "some names are drawn").toBeGreaterThanOrEqual(isPhone(testInfo) ? 0 : 3);
    }
    await expectClean(page, problems);
  });

  test("the route line stands out from what is beside it in both themes (3 to 1)", async ({page, problems}) => {
    await openStory(page, `&t=${CLINTON}`);
    // A point of the route well ahead of the bus, and the ring of pixels around it.
    const mid = story.shape.lonlat[Math.floor(story.shape.lonlat.length * .55)];
    const [x, z] = project(mid[0], mid[1]);
    const ratio = await page.evaluate(([px, pz]) => {
      const a = document.querySelector(".atlas-root").atlas, c = document.querySelector("canvas.atlas-flat"), g = c.getContext("2d");
      const [sx, sy] = a.screen(px, pz), k = c.width / c.clientWidth;
      const lum = (X, Y) => { const d = g.getImageData(Math.round(X * k), Math.round(Y * k), 1, 1).data; const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(d[0]) + .7152 * f(d[1]) + .0722 * f(d[2]); };
      const line = lum(sx, sy);
      let best = 1;
      for (let i = 0; i < 24; i++) { const o = lum(sx + 3 * Math.cos(i * Math.PI / 12), sy + 3 * Math.sin(i * Math.PI / 12)); best = Math.max(best, (Math.max(line, o) + .05) / (Math.min(line, o) + .05)); }
      return best;
    }, [x, z]);
    expect(ratio, "the line against its edge").toBeGreaterThanOrEqual(3);
    await expectClean(page, problems);
  });

  test("Follow, Overview and the delay marks work; Ride along says that it needs the 3D model", async ({page, problems}, testInfo) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    const whole = (await info(page)).k;
    const phone = isPhone(testInfo);
    if (phone) await page.locator('.atlas-tray button[aria-label="Follow the bus"]').click();
    else await page.locator(".atlas-cams button", {hasText: "Follow bus"}).click();
    await expect.poll(async () => (await state(page)).cam).toBe("follow");
    await expect.poll(async () => (await info(page)).k).toBeGreaterThan(whole * 1.8);
    await expect(page).toHaveURL(/cam=follow/);
    // The bus is in the middle of the map.
    const mid = await page.evaluate(() => { const a = document.querySelector(".atlas-root").atlas, b = a.bus().p, c = document.querySelector("canvas.atlas-flat"); const s = a.screen(b[0], b[1]); return [s[0] / c.clientWidth, s[1] / c.clientHeight]; });
    expect(mid[0]).toBeGreaterThan(.35); expect(mid[0]).toBeLessThan(.65);
    expect(mid[1]).toBeGreaterThan(.3); expect(mid[1]).toBeLessThan(.7);
    await page.locator('.atlas-tray button[aria-label="Show delay marks at stops"]').click();
    await expect.poll(async () => (await state(page)).towers).toBe(true);
    await expect.poll(async () => (await info(page)).marks).toBe(STOPS.length);
    await expect(page).toHaveURL(/cam=columns/);
    await expect(page.locator(".atlas-legend")).toContainText("Delay mark: minutes behind, orange past 5");
    // Each mark has its value as a control that goes to its stop.
    await expect(page.locator('.atlas-tag.atlas-delay.hot').first()).toBeVisible();
    await page.locator('.atlas-tray button[aria-label="Show delay marks at stops"]').click();
    await expect.poll(async () => (await state(page)).towers).toBe(false);
    if (!phone) {
      const ride = page.locator(".atlas-cams button", {hasText: "Ride along"});
      await expect(ride).toHaveAttribute("aria-disabled", "true");
      await ride.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".atlas-note")).toContainText("Ride along needs the 3D model.");
      await expect(page.locator(".atlas-note button")).toHaveText("Open the 3D model (about 3.3 MB)");
      expect((await state(page)).kind).toBe("flat");
      await page.locator(".atlas-cams button", {hasText: "Overview"}).click();
      await expect.poll(async () => (await info(page)).k).toBeCloseTo(whole, 2);
    }
    await expectClean(page, problems);
  });

  test("the GPS reports are a layer: each dot is a report, the legend says what the bus mark is, and the address keeps it", async ({page, problems}) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    expect((await info(page)).reports).toBe(0);
    await expect(page.locator(".atlas-legend")).not.toContainText("GPS report");
    const button = page.locator('.atlas-tray button[aria-label="Show the GPS reports of this bus"]');
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/gps=1/);
    // As many dots as the bus made reports under this trip (those in view).
    const bus = story.replay.buses.find(b => b.bus === story.bus), k = story.replay.trips.findIndex(t => t.trip_id === story.trip.trip_id);
    let reports = 0;
    bus.trips.forEach(([from, trip], j) => { if (trip === k) reports += (bus.trips[j + 1]?.[0] ?? bus.t.length) - from; });
    const drawn = (await info(page)).reports;
    expect(drawn).toBeGreaterThan(100);
    expect(drawn).toBeLessThanOrEqual(reports);
    const legend = page.locator(".atlas-legend");
    await expect(legend).toContainText("GPS report: where the bus said it was");
    await expect(legend).toContainText("Bus mark: placed on the route between reports");
    await expect(legend).toContainText("Dashed ring: no new report for 2 minutes");
    await page.reload();
    await ready(page);
    expect(await state(page)).toMatchObject({reports: true, second: COUPEVILLE});
    await expectClean(page, problems);
  });

  test("nothing on the flat map moves while the clock stands still", async ({page, problems}) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    await page.waitForTimeout(700);
    const a = (await info(page)).frames;
    await page.waitForTimeout(900);
    expect((await info(page)).frames, "frames drawn while paused").toBe(a);
    await page.locator(".atlas-transport .atlas-play").click();
    await page.waitForTimeout(500);
    expect((await info(page)).frames).toBeGreaterThan(a);
    await page.locator(".atlas-transport .atlas-play").click();
    await expectClean(page, problems);
  });

  test("a screen reader hears the stop, its time and its result after a step, and nothing while Play runs", async ({page, problems}) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    const spoken = page.locator(".atlas-spoken");
    await expect(spoken).toHaveAttribute("aria-live", "polite");
    await page.locator(".atlas-transport button[aria-label='Next stop']").click();
    await expect(spoken).toHaveText("9:39:45 AM. Last timed stop: Arnold Road, left 9:39:45 AM, late, 2 min 45 sec past the 5-minute limit.");
    await page.locator(".atlas-transport .atlas-play").click();
    await expect(spoken).toHaveText("");
    await page.waitForTimeout(600);
    await expect(spoken).toHaveText("");
    await page.locator(".atlas-transport .atlas-play").click();
    await expectClean(page, problems);
  });

  test("the fleet on the flat map: the same panel, the buses by their status shape, and its own address", async ({page, problems}) => {
    await page.goto("replay.html?view=flat&t=28800#2026-11-20");
    await ready(page);
    const s = await state(page);
    expect(s).toMatchObject({mode: "fleet", kind: "flat", layout: "float", day: "2026-11-20", second: 28800});
    expect(s.buses.length).toBe(20);
    expect((await info(page)).buses).toBeGreaterThan(10);
    await expect(page).toHaveURL(/view=flat&t=28800&cam=overview#2026-11-20$/);
    await expect(page.locator(".atlas-legend")).toBeHidden();
    await expect(page.locator(".atlas-scale")).toBeVisible();
    // A bus tag selects its bus, as in the 3D model.
    const tag = page.locator(".atlas-tag.atlas-bus").first();
    await tag.click();
    await expect.poll(async () => (await state(page)).focus).not.toBe("");
    await expect(page).toHaveURL(/view=flat&t=28800&bus=\w+&cam=follow#2026-11-20$/);
    await page.locator(".atlas-exit").click();
    await closed(page);
    await expect(page.locator("#replay-clock")).toHaveValue("28800");
    await expectClean(page, problems);
  });

  test("passes the accessibility scan: the story, its layers, the stop list and the evidence", async ({page, problems}, testInfo) => {
    const scan = async what => {
      await page.addScriptTag({content: axeSource});
      const found = await page.evaluate(async () => (await window.axe.run(document.querySelector(".atlas-root"), {runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]})).violations
        .map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(" ")).join(" | ")}`));
      expect(found, what).toEqual([]);
    };
    await openStory(page, `&t=${ARNOLD}&gps=1&cam=columns`);
    await scan("the story with both layers");
    await key(page, "list").first().click();
    await expect(page.locator(".atlas-list .atlas-line")).toHaveCount(STOPS.length);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
    await scan("the stop list");
    await key(page, "evidence").first().click();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await scan("the evidence");
    await page.locator('dialog.atlas-evidence button[aria-label="Close"]').click();
    if (isPhone(testInfo) && await page.locator(".atlas-group").count()) {
      await page.evaluate(() => document.querySelector(".atlas-root").scrollTo(0, 0));
      await page.locator(".atlas-group").first().click();
      await expect(page.locator(".atlas-chooser")).toBeVisible();
      await scan("the list of stops that share a target");
    }
    await expectClean(page, problems);
  });

  // --- a phone ---------------------------------------------------------------------------------

  test.describe("on a phone", () => {
    test.beforeEach(({}, testInfo) => { test.skip(!isPhone(testInfo), "phone layout"); });

    test("the first screen: title, clock, place and delay, the map with the bus, the slider and Play, in that order", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const view = page.viewportSize();
      const order = [".atlas-slot-head h1", ".atlas-clock", ".atlas-place", ".atlas-status", "canvas.atlas-flat", ".atlas-range", ".atlas-transport .atlas-play"];
      const boxes = [];
      for (const sel of order) { const b = await page.locator(sel).first().boundingBox(); expect(b, sel).not.toBeNull(); boxes.push(b); }
      for (let i = 1; i < boxes.length; i++) expect(boxes[i].y, `${order[i]} is under ${order[i - 1]}`).toBeGreaterThanOrEqual(boxes[i - 1].y);
      for (const [i, b] of boxes.entries()) expect(b.y + b.height, `${order[i]} is on the first screen`).toBeLessThanOrEqual(view.height + 1);
      await expect(page.locator(".atlas-slot-now")).toContainText("Coupeville P&R");
      await expect(page.locator(".atlas-sentence")).toContainText("4.8 min behind");
      await expect(page.locator(".atlas-est").first()).toHaveText("Estimated from GPS");
      // The map names the story's three places, as the reference design's phone frame does; the one the clock is at is marked.
      expect((await page.locator(".atlas-labels .atlas-tag").allTextContents()).sort()).toEqual(["Clinton", "Coupeville", "Oak Harbor"]);
      await expect(page.locator(".atlas-tag.atlas-here")).toHaveText("Coupeville");
      await page.locator(".atlas-tag", {hasText: "Oak Harbor"}).tap();
      await second(page, HARBOR);
      await page.locator(".atlas-tag", {hasText: "Coupeville"}).tap();
      await second(page, COUPEVILLE);
      // The map has room: at least 250 pixels high, and the bus is on it.
      const map = boxes[4];
      expect(map.height).toBeGreaterThanOrEqual(250);
      const bus = await page.evaluate(() => { const a = document.querySelector(".atlas-root").atlas, p = a.bus().p; return a.screen(p[0], p[1]); });
      expect(bus[0]).toBeGreaterThan(20); expect(bus[0]).toBeLessThan(map.width - 20);
      expect(bus[1]).toBeGreaterThan(50); expect(bus[1]).toBeLessThan(map.height - 10);
      // No sideways scroll.
      expect(await page.evaluate(() => { const r = document.querySelector(".atlas-root"); return r.scrollWidth - r.clientWidth; })).toBeLessThanOrEqual(0);
      await expectClean(page, problems);
    });

    test("while the story plays, the whole route stays in view: the map does not move to follow a bus that is inside it", async ({page, problems}) => {
      await openStory(page, `&t=${CLINTON}`);
      const before = await info(page);
      await page.locator(".atlas-transport .atlas-play").click();
      await expect.poll(async () => (await state(page)).second, {timeout: 30_000}).toBeGreaterThan(CLINTON + 240);
      await page.locator(".atlas-transport .atlas-play").click();
      const after = await info(page), s = await state(page);
      expect(s.cam).toBe("overview");
      expect(after.k).toBeCloseTo(before.k, 6);
      expect(after.center[0]).toBeCloseTo(before.center[0], 6);
      expect(after.center[1]).toBeCloseTo(before.center[1], 6);
      // The same from the last stop, at the other end of the frame.
      await openStory(page, `&t=${HARBOR - 200}`);
      const b2 = await info(page);
      await page.locator(".atlas-transport .atlas-play").click();
      await expect.poll(async () => (await state(page)).playing, {timeout: 30_000}).toBe(false);
      expect((await info(page)).center).toEqual(b2.center);
      await expectClean(page, problems);
    });

    test("Play, the stop steps, the slider and the way to the story are in the lower half, in reach of a thumb, and at least 44 pixels", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const view = page.viewportSize();
      for (const sel of [".atlas-transport .atlas-play", ".atlas-transport button[aria-label='Previous stop']", ".atlas-transport button[aria-label='Next stop']", '[data-key="peek"]', ".atlas-range"]) {
        const b = await page.locator(sel).boundingBox();
        expect(b.y, `${sel} is in the lower half`).toBeGreaterThan(view.height / 2);
        expect(b.height, `${sel} height`).toBeGreaterThanOrEqual(44);
        if (!/range|peek/.test(sel)) expect(b.width, `${sel} width`).toBeGreaterThanOrEqual(44);
      }
      // The chapter's name leads to the story; the bar with Play stays in reach while the story is read.
      await key(page, "peek").click();
      await expect(page.locator(".atlas-storybox .atlas-chapter-title")).toBeInViewport();
      await expect(page.locator(".atlas-transport .atlas-play")).toBeInViewport();
      await page.locator(".atlas-transport button[aria-label='Next stop']").click();
      await second(page, ARNOLD);
      // The 3D model: one labeled press, with its size, 44 pixels high.
      await key(page, "to-3d").scrollIntoViewIfNeeded();
      await expect(key(page, "to-3d")).toHaveText(/Open the 3D model · about 3\.3 MB/);
      expect((await key(page, "to-3d").boundingBox()).height).toBeGreaterThanOrEqual(44);
      await key(page, "to-map").click();
      await expect.poll(() => page.evaluate(() => document.querySelector(".atlas-root").scrollTop)).toBe(0);
      await expectClean(page, problems);
    });

    test("stops too close for a finger share one target that lists them, by touch and by keyboard", async ({page, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const stops = await page.evaluate(() => document.querySelector(".atlas-root").atlas.stops());
      // Every stop is reachable: by its own target or through a group.
      for (const s of stops) expect(s.hidden ? s.group != null : true, `stop ${s.seq}`).toBe(true);
      const group = page.locator(".atlas-handle.atlas-group").filter({has: page.locator('xpath=self::*[contains(@aria-label, "Clinton Ferry")]')});
      await expect(group).toHaveAttribute("aria-label", /^\d+ stops here: .*Clinton Ferry.*Clinton Park & Ride.*\. Show them\.$/);
      const box = await group.boundingBox();
      expect(Math.min(box.width, box.height) + 12, "with the room around it").toBeGreaterThanOrEqual(44);
      await group.tap();
      const chooser = page.locator(".atlas-chooser");
      await expect(chooser).toBeVisible();
      await expect(group).toHaveAttribute("aria-expanded", "true");
      const stage = await page.locator(".atlas-stage").boundingBox(), cb = await chooser.boundingBox();
      expect(cb.y).toBeGreaterThanOrEqual(stage.y);
      expect(cb.y + cb.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
      for (const b of await chooser.locator("button").all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await chooser.locator("button", {hasText: "Clinton Park & Ride"}).tap();
      await second(page, at("197242").observed_s);
      await expect(chooser).toBeHidden();
      // By keyboard: Enter opens the list with the focus in it; Escape closes it and gives the focus back.
      const again = page.locator(".atlas-handle.atlas-group").first();
      await again.focus();
      await page.keyboard.press("Enter");
      await expect(chooser.locator("button").first()).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(chooser).toBeHidden();
      await expect(again).toBeFocused();
      await again.press("Enter");
      await chooser.locator("button").first().press("Enter");
      await expect(chooser).toBeHidden();
      await expectClean(page, problems);
    });

    test("with the network gone after it has opened, the chapters, the stops and the evidence still work", async ({page, context, problems}) => {
      await openStory(page);
      await page.waitForLoadState("networkidle");
      await context.setOffline(true);
      for (let j = 1; j < story.chapters.length; j++) {
        await key(page, "chapter").click();
        await second(page, story.chapters[j].at_s);
      }
      await key(page, "list").click();
      await expect(page.locator(".atlas-list .atlas-line")).toHaveCount(STOPS.length);
      await page.locator('.atlas-list [data-key="stop-20"]').click();
      await second(page, at("178249").observed_s);
      await key(page, "evidence").click();
      const sheet = page.locator("dialog.atlas-evidence");
      await expect(sheet.locator("tbody tr")).toHaveCount(story.trip.stops.filter(s => s.timepoint).length);
      await expect(sheet.locator('p[role="status"]')).toHaveText("The live stop tables could not be read, so no link to them is shown.");
      await sheet.locator('button[aria-label="Close"]').click();
      await context.setOffline(false);
      expect(problems.filter(p => !/ERR_INTERNET_DISCONNECTED|Failed to load resource|could not be read|Failed to fetch/i.test(p))).toEqual([]);
    });

    test("small phones: at 360 by 640 and 320 by 568 nothing is cut, covered or under 44 pixels; a phone on its side uses the rail", async ({page, problems}) => {
      for (const [width, height] of [[360, 640], [320, 568]]) {
        await page.setViewportSize({width, height});
        await openStory(page, `&t=${COUPEVILLE}`);
        expect((await state(page)).layout).toBe("rail-phone");
        expect(await page.evaluate(() => { const r = document.querySelector(".atlas-root"); return r.scrollWidth - r.clientWidth; }), `sideways scroll at ${width}`).toBeLessThanOrEqual(0);
        const small = await page.evaluate(() => [...document.querySelectorAll(".atlas-root button, .atlas-root select, .atlas-root a[href], .atlas-root input")]
          .filter(n => n.offsetParent !== null && !n.closest(".atlas-labels") && !n.closest("nav.atlas-nav") && !n.closest("details:not([open]) nav"))
          .map(n => ({n: n.getAttribute("aria-label") ?? n.textContent.trim().slice(0, 30), r: n.getBoundingClientRect()}))
          .filter(x => x.r.width > 0 && (x.r.height < 43.5 || x.r.width < 43.5)).map(x => `${x.n} ${x.r.width.toFixed(0)}x${x.r.height.toFixed(0)}`));
        expect(small, `controls under 44 pixels at ${width}`).toEqual([]);
        await expect(page.locator(".atlas-transport .atlas-play")).toBeInViewport();
        expect((await page.locator("canvas.atlas-flat").boundingBox()).height).toBeGreaterThanOrEqual(228);
        // The clock does not run into the words beside it: "Estimated from GPS" starts after
        // the clock's last letter, or is on a line of its own; the lines under it are clear of it.
        const words = await page.evaluate(() => { const q = s => document.querySelector(`.atlas-root ${s}`).getBoundingClientRect();
          const est = q(".atlas-slot-now .atlas-est"), am = q(".atlas-clock small"), clock = q(".atlas-clock"), place = q(".atlas-slot-now .atlas-place"), pill = q(".atlas-slot-now .atlas-status"), margin = q(".atlas-slot-now .atlas-margin");
          return {sameLine: est.top < clock.bottom - 4 && est.bottom > clock.top + 4, estLeft: est.left, clockRight: am.right, estRight: est.right, clockBottom: clock.bottom, placeTop: place.top, pillBottom: pill.bottom, marginRight: margin.right, width: innerWidth}; });
        if (words.sameLine) expect(words.estLeft, `"Estimated from GPS" starts after the clock at ${width}`).toBeGreaterThanOrEqual(words.clockRight + 4);
        expect(words.estRight).toBeLessThanOrEqual(words.width);
        expect(words.marginRight).toBeLessThanOrEqual(words.width);
        expect(words.placeTop).toBeGreaterThanOrEqual(words.clockBottom - 1);
        // The whole route shows in the part of the map that the bar does not cover: both ends and the bus.
        // Neither end is under a control, wherever the controls stand: on a screen this short they stand
        // at the two sides of the map (they were a row along its top before the review of commits A to D).
        const seen = await page.evaluate(() => { const r = document.querySelector(".atlas-root"), a = r.atlas, m = r.querySelector("canvas.atlas-flat").getBoundingClientRect(), bar = r.querySelector(".atlas-bar").getBoundingClientRect();
          const controls = [...r.querySelectorAll(".atlas-tools > *")].filter(n => n.getClientRects().length).map(n => { const q = n.getBoundingClientRect(); return [q.left - m.left, q.top, q.right - m.left, q.bottom]; });
          const s = a.stops(); return {controls, bottom: Math.min(m.bottom, bar.top), width: m.width, first: s[0].at, last: s.at(-1).at, mapTop: m.top}; });
        expect(seen.controls.length, `the map's controls at ${width}`).toBeGreaterThanOrEqual(2);
        for (const p of [seen.first, seen.last]) {
          expect(p[0]).toBeGreaterThan(8); expect(p[0]).toBeLessThan(seen.width - 8);
          expect(p[1], `a route end is above the map at ${width}`).toBeGreaterThan(8);
          for (const c of seen.controls) expect(p[0] > c[0] - 4 && p[0] < c[2] + 4 && p[1] + seen.mapTop > c[1] - 4 && p[1] + seen.mapTop < c[3] + 4, `a route end is under the controls at ${width}`).toBe(false);
          expect(p[1] + seen.mapTop, `a route end is under the bar at ${width}`).toBeLessThan(seen.bottom - 8);
        }
      }
      await page.setViewportSize({width: 844, height: 390});
      await openStory(page, `&t=${COUPEVILLE}`);
      expect((await state(page)).layout).toBe("rail-desk");
      await page.locator(".atlas-transport .atlas-play").scrollIntoViewIfNeeded();
      await expect(page.locator(".atlas-transport .atlas-play")).toBeInViewport();
      await expectClean(page, problems);
    });
  });
});
