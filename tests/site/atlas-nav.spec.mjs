// The Replay view's address, its two ways to draw and its touch gestures,
// where one of them can undo another (Service Atlas P2, after the independent
// review of commits A to D: A1 to A5).
//
// What each test holds, by what a reader can see:
//
//   the address   Back and Forward show what an entry asks for and leave the
//                 entry as it is: its second, its evidence, its way to draw,
//                 its day after "#". A reload, and a copy of the address in
//                 a clean tab, show the same thing.
//   the 3D model  a model still on its way never wins over what the reader
//                 did next: Back, Forward, the "Flat" button, Cancel.
//   two fingers   on a phone's flat map two fingers move the map; one finger
//                 scrolls the page; a pinch zooms; fingers that move together
//                 do not zoom.
//   in reach      on a phone, "Loading", Cancel, a failure and "Try again" are
//                 on the screen where the reader is, at a size a finger can
//                 hit, and nothing scrolls to show them.
//
// The tests read the page, the address and the view's own state() only, so
// they can be run on the code of before the corrections, where they fail.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {expect, expectClean, guard, test} from "./fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const STORY = "2026-12-14-1155179";
const story = JSON.parse(fs.readFileSync(path.resolve(here, "../../site/atlas/stories", `${STORY}.json`), "utf8"));
const STOPS = story.trip.stops.filter(s => s.timepoint && s.observed_s != null);
const at = id => STOPS.find(s => s.stop_id === id);
const COUPEVILLE = at("178316").observed_s, ARNOLD = at("178197").observed_s, HARBOR = at("178398").observed_s;
const FIXTURE_DAY = "2026-11-20", OTHER_DAY = "2026-11-19", STORY_DAY = story.service_date;
const fixtureDay = fs.readFileSync(path.resolve(here, "fixture/data/views/replay", `${FIXTURE_DAY}.json`), "utf8");

const root = page => page.locator(".atlas-root");
const state = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.state());
const info = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.info());
const key = (page, k) => page.locator(`.atlas-root [data-key="${k}"]`);
const isPhone = info_ => info_.project.name.startsWith("phone");
const address = page => page.evaluate(() => location.search + location.hash);
async function ready(page) {
  await page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null, null, {timeout: 90_000});
  await expect(page.locator(".atlas-loading")).toHaveCount(0);
  await settled(page);
}
// No file is on its way, no step of the view's own is in the air, and two frames have been drawn.
async function settled(page) {
  await page.evaluate(async () => {
    const a = document.querySelector(".atlas-root").atlas;
    for (let i = 0; i < 40; i++) {
      await a.idle();
      if (!a.state().stepping) break;
      await new Promise(r => setTimeout(r, 50));
    }
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}
// The expanded story on the flat map, by its own address. (A plain story
// address opens the story's short opening screen: atlas-summary.spec.mjs.)
async function openStory(page, extra = "") {
  await page.goto(`replay.html?story=${STORY}${/&view=/.test(extra) ? "" : "&view=flat"}${extra}`);
  await ready(page);
}
// The camera has come to rest: two frames a moment apart show the same middle and scale.
async function still(page) {
  await settled(page);
  await expect.poll(async () => page.evaluate(async () => {
    const a = document.querySelector(".atlas-root").atlas, read = () => JSON.stringify([a.info().center, a.info().k]);
    const one = read();
    await new Promise(r => setTimeout(r, 120));
    return one === read();
  }), {timeout: 15_000, message: "the camera comes to rest"}).toBe(true);
}
const kind = (page, k) => expect.poll(async () => (await state(page)).kind, {timeout: 90_000}).toBe(k);
const second = (page, t) => expect.poll(async () => (await state(page)).second).toBe(t);
const mode = (page, m) => expect.poll(async () => (await state(page)).mode).toBe(m);
// What a reader has in front of them: the address, the clock's second, the
// stop it names, the way to draw, whether the evidence is open and on which
// record, and the day the 2D page under the view is on.
const shown = page => page.evaluate(() => {
  const r = document.querySelector(".atlas-root"), s = r.atlas.state(), sheet = r.querySelector("dialog.atlas-evidence");
  const place = r.querySelector(".atlas-slot-now .atlas-place") ?? r.querySelector(".atlas-panel .atlas-last-name");
  return {
    address: location.search + location.hash, mode: s.mode, second: s.second, kind: s.kind,
    place: s.mode === "story" ? place?.textContent ?? null : null,
    evidence: sheet.open ? `${s.evidence?.trip}/${s.evidence?.seq}` : null,
    row: sheet.open ? sheet.querySelector("tr.on th")?.firstChild?.textContent ?? null : null,
    under: document.getElementById("day-pick")?.value ?? null,
    canvases: r.querySelectorAll("canvas.atlas-canvas").length,
  };
});
// The view says what its address says: the second, the evidence and the way to draw.
function agrees(v, what) {
  const q = new URLSearchParams(v.address.split("#")[0]);
  expect(String(v.second), `${what}: the clock is at the second in the address (${v.address})`).toBe(q.get("t"));
  expect(v.evidence == null ? null : v.evidence.split("/")[1], `${what}: the evidence is open exactly when the address names it (${v.address})`).toBe(q.get("evidence"));
  if (q.get("view")) expect(v.kind, `${what}: the way to draw is the one in the address (${v.address})`).toBe(q.get("view"));
  expect(v.canvases, `${what}: one map`).toBe(1);
}
// A copy of the address in a clean tab shows the same thing, and keeps the address as it was copied.
async function sameInCleanTab(page, context, baseURL, problems, what) {
  const here_ = await shown(page);
  const tab = await context.newPage();
  await guard(tab, {baseURL, problems});
  await tab.setViewportSize(page.viewportSize());
  await tab.goto(page.url());
  await ready(tab);
  const there = await shown(tab);
  await tab.close();
  expect(there, `${what}: a copy of the address in a clean tab`).toEqual(here_);
}
const toModel = async (page, testInfo) => {
  if (isPhone(testInfo) && (await state(page)).layout === "rail-phone") await key(page, "to-3d").click();
  else await page.locator('.atlas-kinds [data-kind="3d"]').click();
};
// The replay holds the story's own day too (as it does for a week after the trip).
// (Routes of the whole context: a clean tab gets the same replay.)
async function holdStoryDay(context, days = [FIXTURE_DAY, STORY_DAY]) {
  await context.route("**/data/views/replay/index.json", r => r.fulfill({json: {days}}));
  await context.route(`**/data/views/replay/${STORY_DAY}.json`, r => r.fulfill({json: story.replay}));
  if (days.includes(OTHER_DAY)) await context.route(`**/data/views/replay/${OTHER_DAY}.json`, r => r.fulfill({body: fixtureDay, contentType: "application/json"}));
}
// A file that does not come until the test lets it.
function hold(page, glob, {fail = false} = {}) {
  let release, n = 0;
  const held = new Promise(r => { release = r; });
  const ready_ = page.route(glob, async route => { n += 1; await held; if (fail) await route.abort(); else await route.continue(); });
  return {ready: ready_, release: () => release(), asked: () => n};
}

test.describe("the address, the 3D model and touch", () => {
  test.describe.configure({timeout: 180_000});

  // --- A1: every step of a journey keeps its own address -------------------------------------

  test("evidence, Show on the map, the 3D model, Back and Forward: each entry keeps its second, its evidence and its way to draw", async ({page, context, baseURL, problems}, testInfo) => {
    await openStory(page, `&t=${COUPEVILLE}`);
    const steps = {};
    const step = async (name, expected) => {
      await settled(page);
      const v = await shown(page);
      expect(v, name).toMatchObject(expected);
      agrees(v, name);
      steps[name] = v;
      return v;
    };
    await step("the story at Coupeville", {second: COUPEVILLE, place: "Coupeville P&R", kind: "flat", evidence: null});
    await sameInCleanTab(page, context, baseURL, problems, "the story at Coupeville");
    // Trip evidence, a step of its own.
    await key(page, "evidence").first().click();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await step("the evidence at Coupeville", {second: COUPEVILLE, evidence: `${story.trip.trip_id}/44`, row: "44. Coupeville Park & Ride", kind: "flat"});
    await sameInCleanTab(page, context, baseURL, problems, "the evidence at Coupeville");
    // Show on the map for Arnold Road (sequence 54): one more step.
    await page.locator('dialog.atlas-evidence tr[data-seq="54"] button').click();
    await second(page, ARNOLD);
    await step("Arnold Road on the flat map", {second: ARNOLD, place: "Arnold Road", kind: "flat", evidence: null});
    // The 3D model: the same entry, which now names it.
    await toModel(page, testInfo);
    await kind(page, "3d");
    const model = await step("Arnold Road in the 3D model", {second: ARNOLD, place: "Arnold Road", kind: "3d", evidence: null});
    expect(model.address).toContain("view=3d");
    // Back: the evidence at Coupeville, on the flat map, as that entry has it.
    await page.goBack();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await kind(page, "flat");
    const back = await step("Back to the evidence", {second: COUPEVILLE, evidence: `${story.trip.trip_id}/44`, row: "44. Coupeville Park & Ride", kind: "flat"});
    expect(back.address, "Back leaves the entry as it was").toBe(steps["the evidence at Coupeville"].address);
    // Forward: Arnold Road in the 3D model, and the address still says so.
    await page.goForward();
    await kind(page, "3d");
    await expect(page.locator("dialog.atlas-evidence")).toBeHidden();
    const forward = await step("Forward to Arnold Road", {second: ARNOLD, place: "Arnold Road", kind: "3d", evidence: null});
    expect(forward.address, "Forward leaves the entry as it was").toBe(model.address);
    await sameInCleanTab(page, context, baseURL, problems, "Forward to Arnold Road");
    // A reload stays at Arnold Road (16 minutes 56 seconds after Coupeville), in the 3D model.
    await page.reload();
    await ready(page);
    const reloaded = await step("a reload", {second: ARNOLD, place: "Arnold Road", kind: "3d", evidence: null});
    expect(reloaded.address).toBe(model.address);
    // The entries behind it are still what they were: the evidence, then (by Close, one step back) the story at Coupeville.
    await page.goBack();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await kind(page, "flat");
    expect((await step("Back after the reload", {second: COUPEVILLE, evidence: `${story.trip.trip_id}/44`})).address).toBe(steps["the evidence at Coupeville"].address);
    await page.locator('dialog.atlas-evidence button[aria-label="Close"]').click();
    await expect(page.locator("dialog.atlas-evidence")).toBeHidden();
    expect((await step("Close", {second: COUPEVILLE, place: "Coupeville P&R", evidence: null})).address).toBe(steps["the story at Coupeville"].address);
    await page.goForward();
    await page.goForward();
    await kind(page, "3d");
    expect((await step("Forward twice", {second: ARNOLD, kind: "3d"})).address).toBe(model.address);
    await expectClean(page, problems);
  });

  test("the 3D model is not drawn again while Back loads the flat map that takes its place", async ({page}, testInfo) => {
    test.skip(isPhone(testInfo), "the fleet's 3D model is the desk's path here");
    await page.addInitScript(() => {
      window.drawn = 0;
      for (const f of ["drawElements", "drawArrays", "drawElementsInstanced"]) {
        const was = WebGL2RenderingContext.prototype[f];
        WebGL2RenderingContext.prototype[f] = function (...a) { window.drawn += 1; return was.apply(this, a); };
      }
    });
    await openStory(page, `&t=${COUPEVILLE}#${FIXTURE_DAY}`);
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    await mode(page, "fleet");
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    await kind(page, "3d");
    await page.reload();
    await ready(page);
    const during = ms => page.evaluate(async ms => { const n = window.drawn; await new Promise(r => setTimeout(r, ms)); return window.drawn - n; }, ms);
    // Alone on the screen, the model draws by itself.
    await expect.poll(() => during(600)).toBeGreaterThan(0);
    // The flat map's file is held, as on a slow line.
    let release;
    const held = new Promise(r => { release = r; });
    await page.route("**/atlas-relief-1/relief.json", async route => { await held; await route.continue(); });
    await page.goBack();
    await expect.poll(() => during(600), {message: "the model rests while the map loads"}).toBe(0);
    release();
    await mode(page, "story");
    await kind(page, "flat");
  });

  // --- A2: the day under a story ---------------------------------------------------------------

  for (const [name, hash] of [["a day the replay has", `#${FIXTURE_DAY}`], ["no day", ""], ["a day the replay does not have", "#2026-11-01"]]) {
    test(`a story opened over ${name} keeps that address through the fleet, the 3D model, Back, Forward and a reload`, async ({page, context, baseURL, problems}, testInfo) => {
      test.skip(isPhone(testInfo), "the fleet's 3D model is the desk's path here; the phone runs the same code in the test with the story's day held");
      await openStory(page, `&t=${COUPEVILLE}${hash}`);
      const first = await shown(page);
      expect(first.address).toBe(`?story=${STORY}&view=flat&t=${COUPEVILLE}&cam=overview${hash}`);
      expect(first.under, "the 2D page under the story").toBe(FIXTURE_DAY);
      // The fleet of the story's day (the fixture's replay does not hold December 14), then its 3D model.
      await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
      await mode(page, "fleet");
      await page.locator('.atlas-kinds [data-kind="3d"]').click();
      await kind(page, "3d");
      await settled(page);
      const fleet = await shown(page);
      expect(fleet.address).toBe(`?view=3d&t=${COUPEVILLE}&bus=127&cam=overview#${STORY_DAY}`);
      await page.goBack();
      await mode(page, "story");
      await kind(page, "flat");
      await settled(page);
      const back = await shown(page);
      expect(back, "Back to the story").toEqual(first);
      await sameInCleanTab(page, context, baseURL, problems, "the story after Back");
      await page.goForward();
      await mode(page, "fleet");
      await kind(page, "3d");
      await settled(page);
      expect(await shown(page), "Forward to the fleet").toEqual(fleet);
      await page.reload();
      await ready(page);
      expect(await shown(page), "the fleet after a reload").toEqual(fleet);
      await page.goBack();
      await mode(page, "story");
      await kind(page, "flat");
      await settled(page);
      expect(await shown(page), "Back after the reload").toEqual(first);
      // "Street map" from the story: the page is on its own day, and says which day the story had.
      await page.locator(".atlas-exit").click();
      await expect(root(page)).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`replay\\.html#${FIXTURE_DAY}$`));
      await expect(page.locator("#day-pick")).toHaveValue(FIXTURE_DAY);
      // And Back from the street map opens the story again, with its address as it was.
      await page.goBack();
      await ready(page);
      expect(await shown(page), "Back from the street map").toEqual(first);
      await expectClean(page, problems);
    });
  }

  test("with the story's day still in the replay, the fleet moves the page under it and the story's entry keeps its own day", async ({page, context, baseURL, problems}, testInfo) => {
    await holdStoryDay(context, [OTHER_DAY, FIXTURE_DAY, STORY_DAY]);
    await openStory(page, `&t=${COUPEVILLE}#${OTHER_DAY}`);
    const first = await shown(page);
    expect(first).toMatchObject({address: `?story=${STORY}&view=flat&t=${COUPEVILLE}&cam=overview#${OTHER_DAY}`, under: OTHER_DAY, kind: "flat"});
    // To the fleet of the story's own day: a new step, and the page under the view follows the fleet.
    if (isPhone(testInfo)) await page.locator(".atlas-modes").scrollIntoViewIfNeeded();
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    await mode(page, "fleet");
    await settled(page);
    const fleet = await shown(page);
    expect(fleet).toMatchObject({address: `?view=flat&t=${COUPEVILLE}&bus=127&cam=follow#${STORY_DAY}`, under: STORY_DAY});
    // Back: the story's entry was not given the fleet's day, and the page under it is on its day again.
    await page.goBack();
    await mode(page, "story");
    await settled(page);
    expect(await shown(page), "Back to the story").toEqual(first);
    await sameInCleanTab(page, context, baseURL, problems, "the story after Back");
    await page.goForward();
    await mode(page, "fleet");
    await settled(page);
    expect(await shown(page), "Forward to the fleet").toEqual(fleet);
    // From the fleet to the story by its button: a new step, which names the day the page then shows.
    await page.locator(".atlas-modes button", {hasText: "story"}).click();
    await mode(page, "story");
    await settled(page);
    const again = await shown(page);
    expect(again).toMatchObject({address: `?story=${STORY}&view=flat&t=${COUPEVILLE}&cam=overview#${STORY_DAY}`, under: STORY_DAY});
    await sameInCleanTab(page, context, baseURL, problems, "the story reached from the fleet");
    // Back twice: the fleet, then the first story entry, each as it was.
    await page.goBack();
    await mode(page, "fleet");
    await settled(page);
    expect(await shown(page)).toEqual(fleet);
    await page.goBack();
    await mode(page, "story");
    await settled(page);
    expect(await shown(page)).toEqual(first);
    // "Street map" from a story whose day the replay holds: the page takes that day and second, as a new step.
    await page.locator(".atlas-exit").click();
    await expect(root(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`replay\\.html#${STORY_DAY}$`));
    await expect(page.locator("#day-pick")).toHaveValue(STORY_DAY);
    await page.goBack();
    await ready(page);
    expect(await shown(page), "Back from the street map").toEqual(first);
    await expectClean(page, problems);
  });

  test("a part after # that cannot be decoded is no day: the story and the page open, and nothing fails", async ({page, problems}) => {
    await openStory(page, `&t=${COUPEVILLE}#%`);
    expect(await shown(page)).toMatchObject({second: COUPEVILLE, place: "Coupeville P&R", under: FIXTURE_DAY});
    await page.goto("replay.html?view=flat#%");
    await ready(page);
    expect(await state(page)).toMatchObject({mode: "fleet", day: FIXTURE_DAY});
    await page.goto("about:blank");
    await page.goto("replay.html#%");
    await expect(page.locator("#day-pick")).toHaveValue(FIXTURE_DAY);
    await expectClean(page, problems);
  });

  // --- A3: a 3D model still on its way never wins over what the reader did next -------------------

  test("Back while the 3D model is on its way: the model that arrives later changes nothing", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the switch on the map is the desk's; the phone's own button is in the phone tests");
    const three = hold(page, "**/vendor/three-0.187.0/three.js*");
    await three.ready;
    await openStory(page, `&t=${COUPEVILLE}`);
    const first = await shown(page);
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    await mode(page, "fleet");
    await settled(page);
    const fleet = await shown(page);
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    await expect(page.locator(".atlas-note")).toContainText("Loading the 3D model");
    await expect.poll(() => three.asked()).toBeGreaterThan(0);
    await page.goBack();
    await mode(page, "story");
    // At once, before the model has arrived: no loading line, no second canvas, the switch at rest.
    await expect(page.locator(".atlas-note")).toBeHidden();
    await expect(page.locator(".atlas-kinds")).not.toHaveAttribute("aria-busy", "true");
    await expect(page.locator("canvas.atlas-canvas")).toHaveCount(1);
    expect(await shown(page), "Back, with the model still on its way").toEqual(first);
    three.release();
    await settled(page);
    await page.waitForTimeout(400);
    await settled(page);
    expect(await shown(page), "after the model has arrived").toEqual(first);
    await expect(page.locator(".atlas-kinds [data-kind='flat']")).toHaveAttribute("aria-pressed", "true");
    // Forward: the fleet as its entry has it, on the flat map (the model was never shown there).
    await page.goForward();
    await mode(page, "fleet");
    await settled(page);
    expect(await shown(page), "Forward to the fleet").toEqual(fleet);
    await expectClean(page, problems);
  });

  test("the Flat button while the 3D model is on its way gives it up, and a model that fails later says nothing", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the switch on the map is the desk's");
    const scene = hold(page, "**/atlas/scene.js*", {fail: true});
    await scene.ready;
    await openStory(page, `&t=${COUPEVILLE}`);
    const first = await shown(page);
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    await expect(page.locator(".atlas-note")).toContainText("Loading the 3D model");
    await page.locator('.atlas-kinds [data-kind="flat"]').click();
    await expect(page.locator(".atlas-note")).toBeHidden();
    await expect(page.locator(".atlas-kinds")).not.toHaveAttribute("aria-busy", "true");
    await expect(page.locator("canvas.atlas-canvas")).toHaveCount(1);
    scene.release();
    await settled(page);
    await page.waitForTimeout(400);
    // The late failure is not this reader's business any more: no line about it, and the story as it was.
    await expect(page.locator(".atlas-note")).toBeHidden();
    expect(await shown(page)).toEqual(first);
    expect(problems.filter(p => !/scene\.js|Failed to load resource|ERR_FAILED/i.test(p))).toEqual([]);
  });

  test("Back and Forward again and again while the 3D model's terrain is on its way end where the last one points", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the same code on every screen; the 3D model is slow in the test browser");
    await openStory(page, `&t=${COUPEVILLE}`);
    const first = await shown(page);
    await page.locator(".atlas-modes button", {hasText: "Fleet"}).click();
    await mode(page, "fleet");
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    await kind(page, "3d");
    await settled(page);
    const fleet = await shown(page);
    expect(fleet.address).toContain("view=3d");
    await page.goBack();
    await mode(page, "story");
    await kind(page, "flat");
    // From here on the 3D model's terrain file does not arrive until the test lets it. (The page asks for it
    // again each time the model is made; its code and its pictures are kept by the browser.)
    const terrain = hold(page, "**/vendor/atlas-geo-1/scene.json*");
    await terrain.ready;
    await page.goForward();
    await expect(page.locator(".atlas-note")).toContainText("Loading the 3D model");
    await expect.poll(() => terrain.asked(), {message: "the model waits for its terrain file"}).toBe(1);
    await page.goBack();
    await expect(page.locator(".atlas-note")).toBeHidden();
    await mode(page, "story");
    expect(await shown(page), "Back, with the model on its way").toEqual(first);
    await page.goForward();
    await expect(page.locator(".atlas-note")).toContainText("Loading the 3D model");
    await expect.poll(() => terrain.asked()).toBe(2);
    await expect(page.locator("canvas.atlas-canvas"), "the map on screen and the one that is being made").toHaveCount(2);
    await page.goBack();
    await expect(page.locator(".atlas-note")).toBeHidden();
    await mode(page, "story");
    await expect(page.locator("canvas.atlas-canvas")).toHaveCount(1);
    terrain.release();
    await settled(page);
    await page.waitForTimeout(400);
    await settled(page);
    expect(await shown(page), "ended on Back: the flat story, its entry as it was").toEqual(first);
    // And ended on Forward: the fleet in the 3D model, its entry as it was.
    await page.goForward();
    await mode(page, "fleet");
    await kind(page, "3d");
    await settled(page);
    expect(await shown(page), "ended on Forward").toEqual(fleet);
    await expectClean(page, problems);
  });

  test("Cancel on the loading line, while Forward waits for the 3D model: the rest of the entry is shown on the flat map, and the address then says so", async ({page, context, baseURL, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the same code on every screen; the loading line of a phone is in the phone tests");
    await openStory(page, `&t=${COUPEVILLE}`);
    await key(page, "evidence").first().click();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await settled(page);
    const sheet = await shown(page);
    await page.locator('dialog.atlas-evidence tr[data-seq="54"] button').click();
    await second(page, ARNOLD);
    await page.locator('.atlas-kinds [data-kind="3d"]').click();
    await kind(page, "3d");
    await settled(page);
    expect((await shown(page)).address).toBe(`?story=${STORY}&view=3d&t=${ARNOLD}&cam=overview`);
    await page.goBack();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await kind(page, "flat");
    // From here on the 3D model's terrain file does not arrive until the test lets it. (The page asks for it
    // again each time the model is made; its code and its pictures are kept by the browser.)
    const terrain = hold(page, "**/vendor/atlas-geo-1/scene.json*");
    await terrain.ready;
    await page.goForward();
    const note = page.locator(".atlas-note");
    await expect(note).toContainText("Loading the 3D model");
    await expect.poll(() => terrain.asked(), {message: "the model waits for its terrain file"}).toBe(1);
    // The evidence of the entry that was left is closed: the loading line and its Cancel can be reached.
    await expect(page.locator("dialog.atlas-evidence")).toBeHidden();
    await note.locator("button", {hasText: "Cancel"}).click();
    await expect(note).toBeHidden();
    await second(page, ARNOLD);
    await settled(page);
    const flat = await shown(page);
    expect(flat).toMatchObject({address: `?story=${STORY}&view=flat&t=${ARNOLD}&cam=overview`, second: ARNOLD, place: "Arnold Road", kind: "flat", evidence: null});
    terrain.release();
    await settled(page);
    await page.waitForTimeout(400);
    expect(await shown(page), "after the terrain has arrived").toEqual(flat);
    await sameInCleanTab(page, context, baseURL, problems, "the entry after Cancel");
    // The entry behind it is as it was.
    await page.goBack();
    await expect(page.locator("dialog.atlas-evidence")).toBeVisible();
    await settled(page);
    expect(await shown(page)).toEqual(sheet);
    await expectClean(page, problems);
  });

  test("at a desk the loading line and the failure line lie over nothing: not the legend, the scale, the camera buttons or a control; Try again opens the model", async ({page, problems}, testInfo) => {
    test.skip(isPhone(testInfo), "the desk's layout; a phone's is in the phone tests");
    for (const size of [{width: 1440, height: 960}, {width: 1280, height: 900}, {width: 1024, height: 768}]) {
      await page.setViewportSize(size);
      let fail = true, release;
      const held = new Promise(r => { release = r; });
      await page.unroute("**/atlas/scene.js*");
      await page.route("**/atlas/scene.js*", async route => { if (fail) { await held; return route.abort(); } return route.continue(); });
      await openStory(page, `&t=${COUPEVILLE}`);
      const over = () => page.evaluate(() => { const r = document.querySelector(".atlas-root"), n = r.querySelector(".atlas-note").getBoundingClientRect(), stage = r.querySelector(".atlas-stage").getBoundingClientRect();
        const hit = [...r.querySelectorAll(".atlas-legend, .atlas-scale, .atlas-cams, .atlas-modes, .atlas-tools > *, .atlas-labels > *, .atlas-handle")].filter(x => x.getClientRects().length)
          .filter(x => { const b = x.getBoundingClientRect(); return !(b.right <= n.left || b.left >= n.right || b.bottom <= n.top || b.top >= n.bottom); }).map(x => x.className);
        return {hit, inside: n.left >= stage.left && n.right <= stage.right && n.top >= stage.top && n.bottom <= stage.bottom, lines: Math.round(n.height / 22)}; });
      await page.locator('.atlas-kinds [data-kind="3d"]').click();
      const note = page.locator(".atlas-note");
      await expect(note).toContainText("Loading the 3D model (about 3.3 MB)…");
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      expect(await over(), `the loading line at ${size.width}`).toMatchObject({hit: [], inside: true});
      release();
      await expect(note.locator(".atlas-note-text")).toHaveText("The 3D model couldn't load.");
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      expect(await over(), `the failure line at ${size.width}`).toMatchObject({hit: [], inside: true});
      fail = false;
      await note.getByRole("button", {name: "Try again"}).click();
      await kind(page, "3d");
      await settled(page);
      await expect(note).toBeHidden();
      expect(await state(page)).toMatchObject({second: COUPEVILLE, mode: "story"});
    }
    expect(problems.filter(p => !/scene\.js|Failed to load resource|ERR_FAILED|could not be loaded/i.test(p))).toEqual([]);
  });

  // --- A4: two fingers on a phone's flat map ---------------------------------------------------------

  test.describe("on a phone", () => {
    test.beforeEach(({}, testInfo) => { test.skip(!isPhone(testInfo), "phone layout"); });

    // Touch contacts as the browser gets them from a screen (CSS pixels of the page).
    async function touch(page, context) {
      const cdp = await context.newCDPSession(page);
      const send = (type, pts) => cdp.send("Input.dispatchTouchEvent", {type, touchPoints: pts.map(([x, y], i) => ({x: Math.round(x), y: Math.round(y), id: i + 1}))});
      // Move every contact from `from` to `to` in small steps.
      const drag = async (from, to, steps = 12) => {
        await send("touchStart", from);
        for (let i = 1; i <= steps; i++) {
          await send("touchMove", from.map((p, j) => [p[0] + (to[j][0] - p[0]) * i / steps, p[1] + (to[j][1] - p[1]) * i / steps]));
          await page.waitForTimeout(16);
        }
        await send("touchEnd", []);
        await settled(page);
      };
      return {drag, tap: async ([x, y]) => { await send("touchStart", [[x, y]]); await page.waitForTimeout(40); await send("touchEnd", []); await settled(page); }};
    }
    // The place of the scene that is under a point of the canvas.
    const under = (page, [x, y]) => page.evaluate(([x_, y_]) => {
      const r = document.querySelector(".atlas-root"), i = r.atlas.info(), c = r.querySelector("canvas.atlas-flat").getBoundingClientRect();
      return [i.center[0] + (x_ - c.left - c.width / 2) / i.k, i.center[1] + (y_ - c.top - c.height / 2) / i.k];
    }, [x, y]);
    const bare = async page => {
      const box = await page.locator("canvas.atlas-flat").boundingBox();
      // A stretch of bare canvas: under the row of controls, clear of every stop's target.
      const y = box.y + box.height * .58, xs = [box.x + box.width * .56, box.x + box.width * .72];
      const hit = await page.evaluate(([y_, xs_]) => xs_.map(x => document.elementFromPoint(x, y_)?.className ?? ""), [y, xs]);
      for (const cls of hit) expect(cls, "the contacts start on the bare map").toContain("atlas-canvas");
      return {box, y, xs};
    };

    test("two fingers move the flat map in every direction and the place under them stays under them; fingers that move together do not zoom", async ({page, context, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const t = await touch(page, context);
      await page.locator('.atlas-root [aria-label="Zoom in"]').click();
      await still(page);
      const {y, xs} = await bare(page);
      for (const [dx, dy, what] of [[60, 0, "to the right"], [-60, 0, "to the left"], [0, 50, "down"], [0, -50, "up"], [40, -40, "up and to the right"]]) {
        const before = await info(page), top = await page.evaluate(() => document.querySelector(".atlas-root").scrollTop);
        const held = await under(page, [(xs[0] + xs[1]) / 2, y]);
        await t.drag([[xs[0], y], [xs[1], y]], [[xs[0] + dx, y + dy], [xs[1] + dx, y + dy]]);
        const after = await info(page);
        // The map moved with the fingers: its middle went the other way by the same distance on the screen.
        expect((before.center[0] - after.center[0]) * after.k, `${what}: across`).toBeCloseTo(dx, 0);
        expect((before.center[1] - after.center[1]) * after.k, `${what}: along`).toBeCloseTo(dy, 0);
        // The place that was under the middle of the two fingers is under it still.
        const now = await under(page, [(xs[0] + xs[1]) / 2 + dx, y + dy]);
        expect(Math.hypot(now[0] - held[0], now[1] - held[1]) * after.k, `${what}: the place under the fingers`).toBeLessThan(1.5);
        // A constant distance between the fingers: no zoom. (The first gesture ends the last
        // thousandth of a pixel of the zoom button's own easing; after it the scale is the same number.)
        expect(Math.abs(after.k / before.k - 1), `${what}: no zoom`).toBeLessThan(dx === 60 && dy === 0 ? 1e-5 : 1e-12);
        // The page did not scroll under two fingers.
        expect(await page.evaluate(() => document.querySelector(".atlas-root").scrollTop), `${what}: the page`).toBe(top);
      }
      // Back and forth ten times: the map is where it started (nothing adds up).
      const start = await info(page);
      for (let i = 0; i < 10; i++) {
        await t.drag([[xs[0], y], [xs[1], y]], [[xs[0] + 30, y + 20], [xs[1] + 30, y + 20]], 5);
        await t.drag([[xs[0] + 30, y + 20], [xs[1] + 30, y + 20]], [[xs[0], y], [xs[1], y]], 5);
      }
      const end = await info(page);
      expect(end.k).toBe(start.k);
      expect(Math.hypot(end.center[0] - start.center[0], end.center[1] - start.center[1]) * end.k, "after ten moves there and back").toBeLessThan(1.5);
      expect((await state(page)).cam).toBe("overview");
      await expectClean(page, problems);
    });

    test("a pinch zooms about the place between the fingers, and a pinch that also moves does both", async ({page, context, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const t = await touch(page, context);
      const {y, xs} = await bare(page);
      const mid = [(xs[0] + xs[1]) / 2, y];
      const before = await info(page), held = await under(page, mid);
      // Apart: 40 pixels more between the fingers on each side.
      await t.drag([[xs[0], y], [xs[1], y]], [[xs[0] - 40, y], [xs[1] + 40, y]]);
      const zoomed = await info(page);
      expect(zoomed.k, "apart is closer").toBeGreaterThan(before.k * 1.3);
      const now = await under(page, mid);
      expect(Math.hypot(now[0] - held[0], now[1] - held[1]) * zoomed.k, "the place between the fingers stays there").toBeLessThan(2);
      // Together again, while both move 30 pixels up: farther, and the place between them goes up with them.
      const held2 = await under(page, mid);
      await t.drag([[xs[0] - 40, y], [xs[1] + 40, y]], [[xs[0], y - 30], [xs[1], y - 30]]);
      const out = await info(page);
      expect(out.k, "together is farther").toBeLessThan(zoomed.k * .8);
      const now2 = await under(page, [mid[0], mid[1] - 30]);
      expect(Math.hypot(now2[0] - held2[0], now2[1] - held2[1]) * out.k).toBeLessThan(2);
      await expectClean(page, problems);
    });

    test("one finger on the map scrolls the page and moves nothing on the map; a sideways try says how the map moves", async ({page, context, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const t = await touch(page, context);
      const {y, xs} = await bare(page);
      const before = await info(page);
      // Up the screen with one finger: the page scrolls, the map's middle and scale do not change.
      await t.drag([[xs[0], y]], [[xs[0], y - 140]]);
      await expect.poll(() => page.evaluate(() => document.querySelector(".atlas-root").scrollTop)).toBeGreaterThan(60);
      const after = await info(page);
      expect(after.center).toEqual(before.center);
      expect(after.k).toBe(before.k);
      await page.evaluate(() => document.querySelector(".atlas-root").scrollTo(0, 0));
      // Sideways with one finger: nothing moves, and a line says what does. It is said once.
      await expect(page.locator(".atlas-note")).toBeHidden();
      const again = await bare(page);
      await t.drag([[again.xs[0], again.y]], [[again.xs[0] + 90, again.y + 4]]);
      expect((await info(page)).center).toEqual(before.center);
      const note = page.locator(".atlas-note");
      await expect(note).toContainText("Use two fingers to move the map");
      await expect(note).toBeInViewport({ratio: 1});
      await note.locator("button", {hasText: "OK"}).tap();
      await expect(note).toBeHidden();
      await t.drag([[again.xs[0], again.y]], [[again.xs[0] + 90, again.y + 4]]);
      await expect(note).toBeHidden();
      await expectClean(page, problems);
    });

    // The independent review of the corrections (handoff section 14) saw the hint stay after a tap on OK, some
    // of the time. Cause: the hint comes from a sideways drag, and a drag that lifts while the finger still
    // moves leaves the browser counting the page as coasting for a moment (it moves nothing: the map takes no
    // sideways scroll). A tap that lands in that moment stops the coasting and is, by the browser's own rule,
    // not made into a click: pointerdown and pointerup reach OK, and no click follows. How long the moment
    // lasts depends on the speed of the lift, so the tap is tried at several gaps after it. (The gap is what
    // the test varies, not a wait for a result. Before the correction at least one of these taps did nothing.)
    test("OK on the two-finger hint takes a finger at once, also right after the drag that brought the hint, and presses nothing under it", async ({page, context, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const cdp = await context.newCDPSession(page);
      const send = (type, pts) => cdp.send("Input.dispatchTouchEvent", {type, touchPoints: pts.map(([x, y]) => ({x: Math.round(x), y: Math.round(y), id: 1}))});
      const note = page.locator(".atlas-note"), ok = key(page, "hint-ok");
      for (const gap of [0, 20, 40, 60, 90, 120, 160, 220]) {
        // The hint is said once in a view: each try starts from a fresh one.
        await page.reload();
        await ready(page);
        const {y, xs} = await bare(page);
        const before = {...await state(page), top: await page.evaluate(() => document.querySelector(".atlas-root").scrollTop), center: (await info(page)).center};
        const clicks = await page.evaluateHandle(() => { const seen = []; document.addEventListener("click", e => seen.push(e.target.dataset.key ?? e.target.className), true); return seen; });
        // A quick sideways drag: the finger lifts while it still moves.
        await send("touchStart", [[xs[0], y]]);
        for (let k = 1; k <= 8; k++) await send("touchMove", [[xs[0] + k * 11, y]]);
        await send("touchEnd", []);
        await expect(note, `gap ${gap}`).toContainText("Use two fingers to move the map");
        const b = await ok.boundingBox();
        await page.waitForTimeout(gap);
        await send("touchStart", [[b.x + b.width / 2, b.y + b.height / 2]]);
        await send("touchEnd", []);
        // Gone in the same turn as the finger's lift: no wait for a click that may not come.
        await expect(note, `a tap ${gap} ms after the drag`).toBeHidden({timeout: 1000});
        await settled(page);
        // Nothing under the line was pressed in its place.
        const after = {...await state(page), top: await page.evaluate(() => document.querySelector(".atlas-root").scrollTop), center: (await info(page)).center};
        expect(after, `a tap ${gap} ms after the drag presses nothing else`).toEqual(before);
        expect(await clicks.jsonValue(), `a tap ${gap} ms after the drag makes no click on something else`).toEqual([]);
      }
      await expectClean(page, problems);
    });

    test("OK on the two-finger hint by keyboard: Enter and Space dismiss it, and the focus goes to the map", async ({page, context, problems}) => {
      const t = await touch(page, context);
      for (const press of ["Enter", "Space"]) {
        await openStory(page, `&t=${COUPEVILLE}`);
        const {y, xs} = await bare(page);
        await t.drag([[xs[0], y]], [[xs[0] + 90, y + 4]]);
        const note = page.locator(".atlas-note"), ok = key(page, "hint-ok");
        await expect(note).toContainText("Use two fingers to move the map");
        await expect(ok).toHaveAccessibleName("OK");
        await ok.focus();
        await page.keyboard.press(press);
        await expect(note, press).toBeHidden();
        await expect(page.locator("canvas.atlas-flat"), `${press}: the focus goes to the map`).toBeFocused();
        // It is said once in a view: a second sideways try says nothing.
        await t.drag([[xs[0], y]], [[xs[0] + 90, y + 4]]);
        await expect(note).toBeHidden();
      }
      await expectClean(page, problems);
    });

    test("without a second finger: zoom by its buttons, a tap brings a place to the middle, and one button shows the whole route again", async ({page, context, problems}) => {
      await openStory(page, `&t=${COUPEVILLE}`);
      const t = await touch(page, context);
      const whole = await info(page);
      // On the whole route a tap on the bare map changes nothing.
      const first = await bare(page);
      await t.tap([first.xs[1], first.y]);
      expect((await info(page)).center).toEqual(whole.center);
      const zin = page.locator('.atlas-root [aria-label="Zoom in"]'), fit = page.locator('.atlas-root [aria-label="Show the whole route"]');
      for (const b of [zin, page.locator('.atlas-root [aria-label="Zoom out"]'), fit]) {
        await expect(b).toBeVisible();
        const box = await b.boundingBox();
        expect(Math.min(box.width, box.height), "a control a finger can hit").toBeGreaterThanOrEqual(44);
      }
      await zin.tap();
      await still(page);
      const {box, y, xs} = await bare(page);
      const wanted = await under(page, [xs[1], y]);
      await t.tap([xs[1], y]);
      await still(page);
      const centered = await info(page);
      expect(Math.hypot(centered.center[0] - wanted[0], centered.center[1] - wanted[1]) * centered.k, "the tapped place is in the middle").toBeLessThan(2);
      expect(centered.k).toBeGreaterThan(whole.k);
      // The whole route again, by one press.
      await fit.tap();
      await still(page);
      const again = await info(page);
      expect(again.k).toBeCloseTo(whole.k, 6);
      expect(again.center[0]).toBeCloseTo(whole.center[0], 6);
      expect(again.center[1]).toBeCloseTo(whole.center[1], 6);
      expect(box.width).toBeGreaterThan(0);
      await expectClean(page, problems);
    });

    // --- A5: the 3D model's loading line, Cancel, a failure and Try again are where the reader is ------

    const SIZES = [[390, 844], [390, 664], [360, 640], [320, 568]];
    // Wholly on the screen, not under the bar, and large enough for a finger.
    async function inReach(page, locator, what) {
      await expect(locator, what).toBeInViewport({ratio: 1});
      const box = await locator.boundingBox(), view = page.viewportSize();
      expect(box.y, `${what}: top`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${what}: bottom`).toBeLessThanOrEqual(view.height);
      const covered = await page.evaluate(([x, y]) => { const n = document.elementFromPoint(x, y); return n?.closest(".atlas-note, .atlas-model-wait, [data-key='to-3d']") ? null : n?.className ?? "nothing"; }, [box.x + box.width / 2, box.y + box.height / 2]);
      expect(covered, `${what}: nothing lies over it`).toBeNull();
      return box;
    }
    const finger = async (page, box, what) => {
      expect(Math.min(box.width, box.height), `${what}: at least 44 pixels`).toBeGreaterThanOrEqual(44);
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    };

    for (const [width, height] of SIZES) {
      test(`${width} by ${height}: Loading and Cancel are where the 3D model was asked for; Cancel keeps the reader's place`, async ({page, problems}) => {
        await page.setViewportSize({width, height});
        const three = hold(page, "**/vendor/three-0.187.0/three.js*");
        await three.ready;
        await openStory(page, `&t=${COUPEVILLE}`);
        const trigger = key(page, "to-3d");
        await trigger.scrollIntoViewIfNeeded();
        const place = await page.evaluate(() => document.querySelector(".atlas-root").scrollTop);
        expect(place, "the button is under the story, a scroll away").toBeGreaterThan(0);
        const asked = await trigger.boundingBox();
        await finger(page, asked, "Open the 3D model");
        // The line that says so, with Cancel: on the screen, as the reader left it. Nothing scrolled.
        const note = page.locator(".atlas-note");
        await expect(note).toContainText("Loading the 3D model (about 3.3 MB)…");
        await expect(note).toHaveAttribute("role", "status");
        await inReach(page, note, "the loading line");
        const cancel = await inReach(page, note.locator("button", {hasText: "Cancel"}), "Cancel on the loading line");
        expect(await page.evaluate(() => document.querySelector(".atlas-root").scrollTop), "nothing scrolled").toBe(place);
        // And at the button itself: it says that the model is loading, and has its own Cancel, in the same place.
        const wait = page.locator(".atlas-model-wait");
        await expect(wait).toContainText("Loading the 3D model…");
        const row = await inReach(page, wait, "the row where the model was asked for");
        expect(Math.abs(row.y - asked.y), "the row is where the button was").toBeLessThan(2);
        const own = await inReach(page, wait.locator("button", {hasText: "Cancel"}), "Cancel where the model was asked for");
        expect(own.height).toBeGreaterThanOrEqual(44);
        // Cancel, by a finger, on the loading line.
        await finger(page, cancel, "Cancel");
        await expect(note).toBeHidden();
        await expect(page.locator(".atlas-spoken")).toHaveText("The 3D model was not opened. The flat map stays.");
        await expect(trigger).toHaveText(/Open the 3D model · about 3\.3 MB/);
        await expect(trigger).toBeFocused();
        expect(await page.evaluate(() => document.querySelector(".atlas-root").scrollTop), "the reader's place after Cancel").toBe(place);
        expect(Math.abs((await trigger.boundingBox()).y - asked.y), "the button is where it was").toBeLessThan(2);
        three.release();
        await settled(page);
        await page.waitForTimeout(300);
        expect(await state(page)).toMatchObject({kind: "flat", second: COUPEVILLE, layout: "rail-phone"});
        await expect(page.locator("canvas.atlas-canvas")).toHaveCount(1);
        await expect(page).not.toHaveURL(/view=3d/);
        await expectClean(page, problems);
      });

      test(`${width} by ${height}: a 3D model that cannot be loaded says so where the reader is, and Try again opens it`, async ({page, problems}) => {
        await page.setViewportSize({width, height});
        let fail = true, tries = 0, release;
        const held = new Promise(r => { release = r; });
        await page.route("**/atlas/scene.js*", async route => { tries += 1; if (fail) { await held; return route.abort(); } return route.continue(); });
        await openStory(page, `&t=${COUPEVILLE}`);
        const trigger = key(page, "to-3d");
        await trigger.scrollIntoViewIfNeeded();
        const place = await page.evaluate(() => document.querySelector(".atlas-root").scrollTop);
        await finger(page, await trigger.boundingBox(), "Open the 3D model");
        const note = page.locator(".atlas-note");
        await expect(note).toContainText("Loading the 3D model");
        // A slow connection, then the download fails.
        await page.waitForTimeout(500);
        release();
        await expect(note.locator(".atlas-note-text")).toHaveText("The 3D model couldn't load.");
        await inReach(page, note, "the line that says it failed");
        const retry = await inReach(page, note.locator("button", {hasText: "Try again"}), "Try again");
        expect(await page.evaluate(() => document.querySelector(".atlas-root").scrollTop), "nothing scrolled").toBe(place);
        // The same at the button that asked: it now tries again, and the line under it says why.
        await expect(trigger).toHaveText(/Try the 3D model again · about 3\.3 MB/);
        await inReach(page, trigger, "the button that asked");
        await expect(page.locator(".atlas-model-error")).toHaveText("The 3D model couldn't load.");
        expect(await state(page)).toMatchObject({kind: "flat", second: COUPEVILLE, layout: "rail-phone"});
        await expect(page).not.toHaveURL(/view=3d/);
        // Try again, by a finger, with the connection back: the model opens at the same second.
        fail = false;
        await finger(page, retry, "Try again");
        await kind(page, "3d");
        await settled(page);
        expect(await state(page)).toMatchObject({second: COUPEVILLE, layout: "float"});
        await expect(page).toHaveURL(new RegExp(`story=${STORY}&view=3d&t=${COUPEVILLE}`));
        await expect(page.locator(".atlas-note")).toBeHidden();
        expect(tries).toBeGreaterThanOrEqual(2);
        expect(problems.filter(p => !/scene\.js|Failed to load resource|ERR_FAILED|could not be loaded/i.test(p))).toEqual([]);
      });
    }

    test("the loading line follows the reader: at the top of the page it is over the bar, and after a scroll it is still on the screen", async ({page, problems}) => {
      const three = hold(page, "**/vendor/three-0.187.0/three.js*");
      await three.ready;
      await openStory(page, `&t=${COUPEVILLE}`);
      await key(page, "to-3d").scrollIntoViewIfNeeded();
      await key(page, "to-3d").tap();
      const note = page.locator(".atlas-note");
      await expect(note).toContainText("Loading the 3D model");
      for (const top of [0, 120, 300, 100000]) {
        await page.evaluate(y => document.querySelector(".atlas-root").scrollTo(0, y), top);
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        await inReach(page, note, `the loading line with the page at ${top}`);
        await inReach(page, note.locator("button", {hasText: "Cancel"}), `Cancel with the page at ${top}`);
        // It does not lie over Play or the slider.
        const lines = await page.evaluate(() => { const q = s => document.querySelector(`.atlas-root ${s}`).getBoundingClientRect(), n = q(".atlas-note");
          return [".atlas-transport .atlas-play", ".atlas-range"].map(s => { const b = q(s); return !(b.right <= n.left || b.left >= n.right || b.bottom <= n.top || b.top >= n.bottom); }); });
        expect(lines, `the loading line is clear of Play and the slider with the page at ${top}`).toEqual([false, false]);
      }
      // The model arrives: the 3D view, at the top of its own page.
      three.release();
      await kind(page, "3d");
      await settled(page);
      expect(await page.evaluate(() => document.querySelector(".atlas-root").scrollTop)).toBe(0);
      await expect(page.locator(".atlas-note")).toBeHidden();
      await expectClean(page, problems);
    });

    // --- the small frame: the header, the chapter's name, the count badge, the scroll ------------------

    for (const [width, height] of [[390, 844], [390, 664], [360, 640], [320, 568]]) {
      test(`${width} by ${height}: nothing is cut short: the brand in the header and the chapter's name in the bar are whole`, async ({page, problems}) => {
        await page.setViewportSize({width, height});
        await openStory(page, `&t=${COUPEVILLE}`);
        // No text in the header or the bar is cut with "…": every visible piece of text has the room it needs.
        const cut = () => page.evaluate(() => [...document.querySelectorAll(".atlas-header *, .atlas-bar *")]
          .filter(n => n.children.length === 0 && n.textContent.trim() && n.getClientRects().length && getComputedStyle(n).visibility !== "hidden")
          .filter(n => { const box = [n, n.parentElement].find(x => /hidden|clip/.test(getComputedStyle(x).overflow + getComputedStyle(x).overflowX)); return box && box.scrollWidth > box.clientWidth + 1; })
          .map(n => n.textContent.trim()));
        expect(await cut(), "text cut short at Coupeville").toEqual([]);
        // The brand: its link is named in full; the wordmark is whole or not shown at all.
        const brand = page.locator(".atlas-brand");
        await expect(brand).toHaveAttribute("aria-label", "Island Transit Data, home");
        await expect(brand.locator("svg")).toBeVisible();
        const word = brand.locator("> span");
        if (await word.isVisible()) expect(await word.evaluate(n => n.scrollWidth <= n.clientWidth + 1), "the wordmark is whole").toBe(true);
        expect((await brand.boundingBox()).width, "the brand is a target a finger can hit").toBeGreaterThanOrEqual(44);
        // The chapter's name in the bar is whole, at every chapter.
        for (let j = 0; j < story.chapters.length; j++) {
          const peek = key(page, "peek");
          await page.locator(".atlas-root .atlas-range").evaluate((n, t) => { n.value = t; n.dispatchEvent(new Event("input", {bubbles: true})); n.dispatchEvent(new Event("change", {bubbles: true})); }, story.chapters[j].at_s);
          await second(page, story.chapters[j].at_s);
          await expect(peek.locator(".atlas-peek-title")).toHaveText(story.chapters[j].title);
          const whole = await peek.locator(".atlas-peek-title").evaluate(n => { const r = document.createRange(); r.selectNodeContents(n); const t = r.getBoundingClientRect(), b = n.closest("button").getBoundingClientRect();
            return {inside: t.left >= b.left - .5 && t.right <= b.right + .5 && t.top >= b.top - .5 && t.bottom <= b.bottom + .5, clipped: n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1, ellipsis: getComputedStyle(n).textOverflow}; });
          expect(whole, `"${story.chapters[j].title}" in the bar`).toEqual({inside: true, clipped: false, ellipsis: "clip"});
          expect(await cut(), `text cut short at chapter ${j + 1}`).toEqual([]);
          await expect(page.locator(".atlas-transport .atlas-play")).toBeInViewport({ratio: 1});
        }
        await expectClean(page, problems);
      });

      test(`${width} by ${height}: the stop the clock is at and both ends of the route show on the map: no count badge lies over the stop, and the route is large enough to read`, async ({page, problems}) => {
        await page.setViewportSize({width, height});
        await openStory(page, `&t=${COUPEVILLE}`);
        // At every timed stop: the stop the clock is at shows its mark and its ring. No count badge lies over it,
        // and it is in the part of the map that shows. Both ends of the route are there too.
        for (const s of STOPS) {
          await page.locator(".atlas-root .atlas-range").evaluate((n, t) => { n.value = t; n.dispatchEvent(new Event("input", {bubbles: true})); n.dispatchEvent(new Event("change", {bubbles: true})); }, s.observed_s);
          await second(page, s.observed_s);
          await settled(page);
          const seen = await page.evaluate(seq => {
            const r = document.querySelector(".atlas-root"), a = r.atlas, map = r.querySelector("canvas.atlas-flat").getBoundingClientRect(), bar = r.querySelector(".atlas-bar").getBoundingClientRect();
            const stops = a.stops(), me = stops.find(x => x.seq === seq), ends = [stops[0], stops.at(-1)];
            const badges = [...r.querySelectorAll(".atlas-handle.atlas-group")].filter(b => !b.hidden).map(b => { const q = b.querySelector("span").getBoundingClientRect(); return {x: q.left + q.width / 2 - map.left, y: q.top + q.height / 2 - map.top, r: q.width / 2}; });
            const tools = [...r.querySelectorAll(".atlas-tools > *")].filter(n => n.getClientRects().length).map(n => { const q = n.getBoundingClientRect(); return [q.left - map.left, q.top - map.top, q.right - map.left, q.bottom - map.top]; });
            return {me: me.at, ends: ends.map(e => e.at), badges, tools, width: map.width, bottom: Math.min(map.bottom, bar.top) - map.top};
          }, s.stop_sequence);
          const RING = 14;
          for (const b of seen.badges) expect(Math.hypot(b.x - seen.me[0], b.y - seen.me[1]), `a count badge over the stop the clock is at (${s.name}) at ${width}`).toBeGreaterThanOrEqual(b.r + RING);
          for (const [what, p] of [[`the stop the clock is at (${s.name})`, seen.me], ["the first stop", seen.ends[0]], ["the last stop", seen.ends[1]]]) {
            expect(p[0], `${what}: left`).toBeGreaterThan(RING); expect(p[0], `${what}: right`).toBeLessThan(seen.width - RING);
            expect(p[1], `${what}: top`).toBeGreaterThan(RING); expect(p[1], `${what}: above the bar`).toBeLessThan(seen.bottom - RING);
            for (const t of seen.tools) expect(p[0] > t[0] - 4 && p[0] < t[2] + 4 && p[1] > t[1] - 4 && p[1] < t[3] + 4, `${what} is under a control at ${width}`).toBe(false);
          }
        }
        // The route is drawn large enough to read: from its first stop to its last, at least 150 pixels.
        const span = await page.evaluate(() => { const s = document.querySelector(".atlas-root").atlas.stops(); return Math.hypot(s[0].at[0] - s.at(-1).at[0], s[0].at[1] - s.at(-1).at[1]); });
        expect(span, `the route from end to end at ${width} by ${height}`).toBeGreaterThanOrEqual(150);
        await expectClean(page, problems);
      });

      test(`${width} by ${height}: what the bar's chapter button and "All 10 stops" scroll to starts under the bar, not behind it`, async ({page, problems}) => {
        await page.setViewportSize({width, height});
        await openStory(page, `&t=${COUPEVILLE}`);
        const clear = async (sel, what) => {
          await expect.poll(async () => page.evaluate(s => { const r = document.querySelector(".atlas-root"), bar = r.querySelector(".atlas-bar").getBoundingClientRect(), n = r.querySelector(s)?.getBoundingClientRect(); return n ? n.top - bar.bottom : -1; }, sel), {message: `${what} starts under the bar`}).toBeGreaterThanOrEqual(4);
          await expect(page.locator(`.atlas-root ${sel}`).first(), what).toBeInViewport({ratio: 1});
        };
        await key(page, "peek").tap();
        await clear(".atlas-storybox .atlas-slot-body .atlas-row", "the chapter's number");
        await clear(".atlas-storybox .atlas-chapter-title", "the chapter's title");
        await key(page, "list").scrollIntoViewIfNeeded();
        await key(page, "list").tap();
        await clear(".atlas-storybox .atlas-list .atlas-line", "the first stop of the list");
        await expectClean(page, problems);
      });
    }
  });
});
