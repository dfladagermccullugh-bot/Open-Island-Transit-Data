// How the camera goes from one way to draw a story to another (takeOff in
// site/atlas/atlas.js), after the reference design's interaction study
// (Figma 40:114): "Fly down only on request. Preserve the selected second.
// With reduced motion, cut straight to the new view."
//
// Each test notes the frames that the maps draw: the camera, the bus's place
// in the window, the second and the address.
import {expect, expectClean, test} from "./fixtures.mjs";

const STORY = "2026-12-14-1155179";
const state = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.state());
const camera = page => page.evaluate(() => document.querySelector(".atlas-root").atlas.camera());
const kind = (page, k) => expect.poll(async () => (await state(page)).kind, {timeout: 90_000}).toBe(k);
// The controls stand in other places on a phone: the one that shows is pressed.
const full = page => page.locator('.atlas-root [data-key="sum-full"]:visible, .atlas-root [data-key="expand-flat"]:visible').first();
const follow = page => page.locator('.atlas-root .atlas-cams button:visible:text("Follow bus"), .atlas-root button[aria-label="Follow the bus"]:visible').first();
const model = page => page.locator('.atlas-root [data-kind="3d"]:visible, .atlas-root [data-key="to-3d"]:visible').first();
async function openStory(page, extra = "") {
  await page.goto(`replay.html?story=${STORY}${extra}`);
  await ready(page);
}
async function ready(page) {
  await page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null, null, {timeout: 90_000});
  await expect(page.locator(".atlas-loading")).toHaveCount(0);
  await page.evaluate(async () => {
    await document.querySelector(".atlas-root").atlas.idle();
    await document.fonts.ready;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}
const note = page => page.evaluate(() => {
  const seen = window.noted = [];
  const look = () => {
    const a = document.querySelector(".atlas-root")?.atlas, s = a?.state(), b = a?.bus(), at = b && a.screen(b.p[0], b.p[1]), r = document.querySelector("canvas.atlas-canvas")?.getBoundingClientRect();
    if (at && r) seen.push({kind: s.kind, second: s.second, playing: s.playing, cam: a.camera(), bus: [r.left + at[0], r.top + at[1]], box: [r.left, r.top, r.right, r.bottom], address: location.search});
    window.noting = requestAnimationFrame(look);
  };
  look();
});
const frames = page => page.evaluate(() => (cancelAnimationFrame(window.noting), window.noted));
const still = page => expect.poll(async () => {
  const a = await camera(page);
  await page.waitForTimeout(250);
  return JSON.stringify(a) === JSON.stringify(await camera(page));
}, {timeout: 60_000}).toBe(true);
const inside = f => f.bus[0] >= f.box[0] && f.bus[0] <= f.box[2] && f.bus[1] >= f.box[1] && f.bus[1] <= f.box[3];
// The steps of a move: the frames whose distance is another than the last one's.
const steps = list => list.filter((f, i) => !i || Math.abs(f.cam.dist - list[i - 1].cam.dist) > .01);
async function expand(page) {
  // At a desk the way to the full replay is in the trip's evidence.
  if (!await full(page).isVisible()) await page.locator('.atlas-root [data-key="evidence"]:visible').first().click();
  await full(page).click();
  await kind(page, "flat");
  await still(page);
}

test.describe("from one map to another", () => {
  test.describe.configure({timeout: 120_000});

  test("the full replay starts from the opening screen's map and moves to the whole route, at the same second", async ({page, problems}, testInfo) => {
    await openStory(page);
    await note(page);
    await expand(page);
    const all = await frames(page), before = all.filter(f => f.kind === "summary").at(-1), after = all.filter(f => f.kind === "flat"), end = after.at(-1);
    // (At a desk the two maps have nearly one scale, and the bus hardly moves.)
    if (testInfo.project.name.startsWith("phone")) expect(steps(after).length, "the camera passes through places on its way").toBeGreaterThan(4);
    expect(after.every(inside), "the bus is in the window all the way").toBe(true);
    // The second frame: the first is noted before the new layout has its sizes, and is drawn again.
    for (const [i, f] of after.slice(1, 3).entries()) expect(Math.hypot(f.bus[0] - before.bus[0], f.bus[1] - before.bus[1]), `the bus is where the opening screen had it, frame ${i + 2}`).toBeLessThan(25);
    expect(new Set(all.map(f => f.second)).size, "one second").toBe(1);
    expect(all.some(f => f.playing), "no Play").toBe(false);
    expect(new Set(after.map(f => f.address)).size, "one address").toBe(1);
    // It ends where the address alone puts it.
    await page.reload();
    await ready(page);
    await kind(page, "flat");
    await still(page);
    const own = await camera(page);
    for (const k of ["x", "z", "dist"]) expect(Math.abs(own[k] - end.cam[k]), k).toBeLessThan(2);
    await expectClean(page, problems);
  });

  test("the 3D model, asked for, flies down to the bus; the second and the pause stay", async ({page, problems}) => {
    await openStory(page);
    await expand(page);
    await follow(page).click();
    await still(page);
    const {second} = await state(page);
    await note(page);
    await model(page).click();
    await kind(page, "3d");
    await still(page);
    const down = (await frames(page)).filter(f => f.kind === "3d"), moves = steps(down);
    expect(moves.length, "the camera passes through places on its way").toBeGreaterThan(4);
    expect(down[0].cam.el, "it starts from above").toBeGreaterThan(1.4);
    expect(down[0].cam.dist).toBeGreaterThan(down.at(-1).cam.dist * 1.5);
    for (let i = 1; i < moves.length; i++) expect(moves[i].cam.dist, "always down").toBeLessThan(moves[i - 1].cam.dist);
    expect(down.slice(1).every(inside), "the bus is in the window all the way").toBe(true);
    expect([...new Set(down.map(f => f.second))]).toEqual([second]);
    expect(await state(page)).toMatchObject({cam: "follow", playing: false, second});
    await expectClean(page, problems);
  });

  // Back to the flat map (EXTRA-V13).
  const flat = page => page.locator('.atlas-root [data-kind="flat"]:visible').first();
  const open3d = async page => { await openStory(page, "&view=3d"); await kind(page, "3d"); await still(page); };
  test("from the 3D model the camera rises to look straight down, and the flat map takes over with the bus in its place", async ({page, problems}) => {
    await open3d(page);
    const {second} = await state(page), length = await page.evaluate(() => history.length);
    await note(page);
    await flat(page).click();
    await kind(page, "flat");
    await still(page);
    const all = await frames(page), up = all.filter(f => f.kind === "3d"), after = all.filter(f => f.kind === "flat");
    expect(steps(up).length, "the camera passes through places on its way up").toBeGreaterThan(3);
    expect(up.at(-1).cam.el, "it looks straight down").toBeGreaterThan(1.45);
    expect(up.every(inside), "the bus is in the window all the way").toBe(true);
    // The hand-over: the first drawn frames of the flat map have the bus where the model had it.
    const last = up.at(-1), next = after.slice(0, 3).map(f => Math.hypot(f.bus[0] - last.bus[0], f.bus[1] - last.bus[1]));
    expect(Math.min(...next), "the bus stays in its place").toBeLessThan(45);
    expect(after.every(inside)).toBe(true);
    expect([...new Set(all.map(f => f.second))]).toEqual([second]);
    expect(await state(page)).toMatchObject({kind: "flat", cam: "follow", playing: false, second});
    await expect(page).toHaveURL(/view=flat&t=\d+&cam=follow/);
    expect(await page.evaluate(() => history.length), "no step of the history of its own").toBe(length);
    await expectClean(page, problems);
  });

  test("on the way up, the 3D model asked for again keeps it, and a hand on the map brings the flat map at once", async ({page, problems}) => {
    await open3d(page);
    const home = await camera(page), {second} = await state(page);
    // Pressed inside the page, in the middle of the rise: a press from outside can come after its end.
    const midway = what => page.evaluate(act => new Promise(done => {
      const root = document.querySelector(".atlas-root"), seen = n => n.getClientRects().length && getComputedStyle(n).visibility !== "hidden";
      [...root.querySelectorAll('[data-kind="flat"]')].find(seen).click();
      const look = () => {
        const el = root.atlas.camera().el;
        if (root.atlas.state().kind !== "3d") return done(`the flat map came first, at ${el}`);
        if (el < .7) return requestAnimationFrame(look);
        if (act === "3d") [...root.querySelectorAll('[data-kind="3d"]')].find(seen).click();
        else [...root.querySelectorAll("canvas.atlas-canvas")].find(seen).dispatchEvent(new PointerEvent("pointerdown", {pointerId: 1, bubbles: true}));
        done("pressed on the way up");
      };
      look();
    }), what);
    expect(await midway("3d")).toBe("pressed on the way up");
    await still(page);
    expect(await state(page)).toMatchObject({kind: "3d", cam: "follow", second});
    const again = await camera(page);
    for (const k of ["dist", "el", "az"]) expect(again[k], k).toBeCloseTo(home[k], 1);
    expect(await page.locator("canvas.atlas-canvas").count()).toBe(1);
    expect(await midway("hand")).toBe("pressed on the way up");
    await kind(page, "flat");
    expect(await state(page)).toMatchObject({kind: "flat", second});
    expect(await page.locator("canvas.atlas-canvas").count()).toBe(1);
    await expectClean(page, problems);
  });

  test("a flat map given up before it came does not move the camera when it arrives", async ({page, problems}) => {
    await open3d(page);
    const home = await camera(page), {second} = await state(page);
    let release, asked = 0;
    const held = new Promise(done => { release = done; });
    await page.route("**/atlas/relief.js*", async route => { asked += 1; await held; await route.fallback(); });
    await flat(page).click();
    await expect.poll(() => asked, {timeout: 60_000}).toBeGreaterThan(0);
    await model(page).click();
    await note(page);
    release();
    await page.waitForFunction(() => window.noted.length > 40, null, {timeout: 60_000});
    await page.waitForTimeout(1500);
    await still(page);
    const all = await frames(page);
    expect(Math.max(...all.map(f => f.cam.el)), "the camera stays down").toBeCloseTo(home.el, 1);
    expect(await state(page)).toMatchObject({kind: "3d", second});
    expect(await page.locator("canvas.atlas-canvas").count()).toBe(1);
    await expectClean(page, problems);
  });

  test("a camera that never gets there does not hold the flat map up", async ({page, problems}) => {
    await open3d(page);
    const {second} = await state(page);
    // The view's easing (atlas.js) stands still, and the map goes on drawing.
    await page.evaluate(() => { const real = Math.exp; Math.exp = x => (x <= 0 ? 1 : real(x)); });
    await flat(page).click();
    await kind(page, "flat");
    expect(await state(page)).toMatchObject({kind: "flat", second});
    await expectClean(page, problems);
  });

  test("a flat map that does not come leaves the 3D model as it was", async ({page, problems}) => {
    await open3d(page);
    const home = await camera(page), {second} = await state(page);
    await page.route("**/atlas/relief.js*", route => route.abort());
    await page.route("**/atlas-relief-1/*.webp", route => route.abort());
    await flat(page).click();
    await expect(page.locator(".atlas-note")).toContainText(/flat map couldn't load/i, {timeout: 60_000});
    await still(page);
    expect(await state(page)).toMatchObject({kind: "3d", second});
    expect(await camera(page)).toEqual(home);
    expect(problems.filter(p => !/relief|Failed to load resource|ERR_FAILED|could not be loaded/i.test(p))).toEqual([]);
  });

  test("with reduced motion the new map is simply there", async ({page, problems}) => {
    await page.emulateMedia({reducedMotion: "reduce"});
    await openStory(page);
    await note(page);
    await expand(page);
    expect(steps((await frames(page)).filter(f => f.kind === "flat").slice(1)).length).toBe(1);
    await note(page);
    await model(page).click();
    await kind(page, "3d");
    await still(page);
    expect(steps((await frames(page)).filter(f => f.kind === "3d")).length).toBe(1);
    // And back: no rise, and the flat map at its own view.
    await note(page);
    await page.locator('.atlas-root [data-kind="flat"]:visible').first().click();
    await kind(page, "flat");
    await still(page);
    const back = await frames(page);
    expect(steps(back.filter(f => f.kind === "3d")).length).toBe(1);
    expect(steps(back.filter(f => f.kind === "flat").slice(1)).length).toBe(1);
    await expectClean(page, problems);
  });

  test("Back and Forward do not fly", async ({page, problems}) => {
    await openStory(page);
    await expand(page);
    await page.goBack();
    await kind(page, "summary");
    await note(page);
    await page.goForward();
    await kind(page, "flat");
    await still(page);
    expect(steps((await frames(page)).filter(f => f.kind === "flat").slice(1)).length).toBe(1);
    await expectClean(page, problems);
  });

  // The tablet's sizes: the map beside the rail is narrower than its controls in one row.
  for (const [width, height] of [[768, 1024], [820, 1180], [960, 900], [1000, 800], [1024, 768]]) {
    test(`${width} by ${height}: the controls on the flat map stand clear of each other, inside the map`, async ({page, problems}, testInfo) => {
      test.skip(testInfo.project.name.startsWith("phone"), "a tablet's window");
      await page.setViewportSize({width, height});
      await openStory(page);
      await expand(page);
      // With the line that says the 3D model is on its way, which needs a place too.
      let release;
      const held = new Promise(r => { release = r; });
      await page.route("**/atlas/scene.js*", async route => { await held; await route.continue(); });
      await model(page).click();
      await expect(page.locator(".atlas-note")).toContainText("Loading the 3D model");
      const wrong = await page.evaluate(() => {
        const box = n => n.getBoundingClientRect(), stage = document.querySelector(".atlas-stage"), s = box(stage), out = [];
        const parts = [".atlas-modes", ".atlas-modes > :last-child", ".atlas-kinds", ".atlas-north", ".atlas-tray", ".atlas-tray + .atlas-tray", ".atlas-cams", ".atlas-legend", ".atlas-scale", ".atlas-note"].map(q => [q, stage.querySelector(q)]).filter(([, n]) => n?.getClientRects().length);
        parts.forEach(([name, n], i) => {
          const a = box(n);
          if (a.left < s.left || a.right > s.right || a.bottom > s.bottom) out.push(`${name} leaves the map`);
          for (const [other, m] of parts.slice(i + 1)) {
            const b = box(m);
            if (!n.contains(m) && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.push(`${name} and ${other}`);
          }
        });
        const rail = box(document.querySelector(".atlas-panel")), last = box([...document.querySelectorAll(".atlas-shortcuts button")].at(-1)), play = box(document.querySelector(".atlas-play"));
        if (last.right > rail.right) out.push("the last stop is cut");
        if (Math.abs(play.width - play.height) > 1) out.push("Play is not round");
        return out;
      });
      expect(wrong).toEqual([]);
      await page.locator(".atlas-note button", {hasText: "Cancel"}).click();
      release();
      await expectClean(page, problems);
    });
  }

  test("a reader who turns the wheel while the map moves has the map", async ({page, problems}) => {
    await openStory(page);
    await page.evaluate(() => {
      const a = document.querySelector(".atlas-root").atlas;
      const wait = () => {
        if (a.state().kind !== "flat") return requestAnimationFrame(wait);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          document.querySelector("canvas.atlas-canvas").dispatchEvent(new WheelEvent("wheel", {deltaY: -180, bubbles: true, cancelable: true}));
          window.taken = true;
        }));
      };
      wait();
    });
    await expand(page);
    await page.waitForFunction(() => window.taken);
    await still(page);
    const mine = await camera(page);
    await page.reload();
    await ready(page);
    await kind(page, "flat");
    await still(page);
    expect((await camera(page)).dist, "the wheel had brought the map closer than the whole route").toBeGreaterThan(mine.dist * 1.1);
    await expectClean(page, problems);
  });
});
