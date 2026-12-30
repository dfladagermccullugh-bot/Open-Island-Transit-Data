// A stop record in Replay when one part of it does not load (DUE-136), and the
// words the view says about itself against the code they describe (DUE-135).
//
//   - the record's code fails: the request stays on screen as the link names
//     it, with the same request once more; no other day, no empty fleet, and
//     the address stands
//   - the map fails: the record, its evidence and its address stay, and Try the
//     map again asks for the map only
//   - the view itself fails: the page under it offers the same record again
//   - the flat map fails beside a 3D model on screen: Try again in the note
import fs from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {gzipSync} from "node:zlib";
import {expect, test} from "./fixtures.mjs";
import {HOLD_S, INTERPOLATE_S} from "../../site/replay-clock.js";

const here = path.dirname(fileURLToPath(import.meta.url)), SITE = path.resolve(here, "../../site");
const VIEWS = path.join(here, "fixture-records/B/views");
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const LINK = "replay.html?rec=2026-11-25~T2~3&t=23281", OWN = 23281;

// The fixture's records in place of the site's replay files, with the record switch on.
async function serve(page) {
  await page.route(/\/data\/views\/(replay|stops)\/[^/?]+\.json(\?.*)?$/, route => {
    const file = path.join(VIEWS, new URL(route.request().url()).pathname.split("/data/views/")[1]);
    return fs.existsSync(file) ? route.fulfill({body: fs.readFileSync(file), contentType: "application/json"}) : route.fulfill({status: 404, body: ""});
  });
  await page.route(/\/replay\.html(\?.*)?$/, async route => {
    const response = await route.fetch();
    await route.fulfill({response, body: (await response.text()).replace(/window\.OITD_ATLAS_LINKS = (true|false);/, "window.OITD_ATLAS_LINKS = true;")});
  });
}
// Every request for `file` fails until the returned gate is opened; the gate counts them.
async function broken(page, file) {
  const gate = {open: false, asked: 0};
  await page.route(file, route => { gate.asked += 1; return gate.open ? route.fallback() : route.abort("connectionreset"); });
  return gate;
}
const st = page => page.evaluate(() => document.querySelector(".atlas-root")?.atlas?.state() ?? null);
const ready = page => page.waitForFunction(() => document.querySelector(".atlas-root")?.atlas != null && !document.querySelector(".atlas-loading"), null, {timeout: 20_000});
const press = async (page, target, info) => { if (info.project.name.startsWith("phone")) await target.tap(); else { await target.focus(); await page.keyboard.press("Enter"); } };
const sideways = page => page.evaluate(() => { const r = document.querySelector(".atlas-root"); return r.scrollWidth - r.clientWidth; });
const scan = async page => {
  await page.addScriptTag({content: axeSource});
  expect(await page.evaluate(async () => (await window.axe.run(document.querySelector(".atlas-root"), {runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]})).violations
    .map(v => `${v.id}: ${v.nodes.map(n => n.target).join(", ")}`))).toEqual([]);
};
const shown = page => expect.poll(async () => (await st(page))?.record?.shown?.trip ?? null, {timeout: 20_000}).toBe("T2");
const sameLink = (page, t = true) => { const q = new URL(page.url()).searchParams; expect([q.get("rec"), q.get("bus"), ...(t ? [q.get("t")] : [])]).toEqual(["2026-11-25~T2~3", null, ...(t ? [String(OWN)] : [])]); };

test.describe("a stop record survives a part that does not load (DUE-136)", () => {
  test.setTimeout(90_000);

  for (const file of ["record-io", "record-view", "record-nav", "record-reader"]) {
    test(`${file}.js fails: the request stays, and Try again opens the same record without a reload`, async ({page}, info) => {
      await serve(page);
      const gate = await broken(page, new RegExp(`/atlas/${file}\\.js`));
      await page.goto(LINK);
      await ready(page);
      await page.evaluate(() => { window.sameDocument = true; });
      const box = page.locator(".atlas-lost");
      await expect(box.locator("h1")).toHaveText("Trip T2");
      await expect(box).toContainText("Nov 25, 2026");
      await expect(box).toContainText("Stop 3 of the trip");
      await expect(box.locator("h2")).toHaveText("The record couldn't load");
      await expect(box.locator("h2")).toBeFocused();
      // Nothing stands in for it: no fleet, no day picker, no other day's link.
      for (const sel of [".atlas-panel", ".atlas-dock", ".atlas-modes", ".atlas-stage"]) await expect(page.locator(sel)).toBeHidden();
      await expect(box.locator("a:visible")).toHaveAttribute("href", "replay.html#2026-11-25");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      sameLink(page);
      if (file === "record-io") await scan(page);
      // It fails once more: the same words, the same address, the focus where it was.
      const again = page.locator('[data-key="record-retry"]'), before = gate.asked;
      await press(page, again, info);
      await expect.poll(() => gate.asked).toBeGreaterThan(before);
      await expect(box.locator("h2")).toHaveText("The record couldn't load");
      await expect(again).not.toHaveAttribute("aria-disabled", "true");
      sameLink(page);
      gate.open = true;
      await press(page, again, info);
      await shown(page);
      await expect(box).toHaveCount(0);
      await expect(page.locator(".atlas-rec h1")).toHaveText("Midway Mall");
      await expect(page.locator(".atlas-rec-clock")).toHaveText("6:28:01 am");
      await expect(page.locator(".atlas-rec h1")).toBeFocused();
      expect((await st(page)).kind).toBe("flat");
      expect(await page.evaluate(() => window.sameDocument)).toBe(true);
      sameLink(page);
    });
  }

  for (const [name, file] of [["the map's data", /\/atlas-relief-1\/relief\.json/], ["the map's code", /\/atlas\/relief\.js/]]) {
    test(`${name} fails: the record and its evidence stay, and only the map is asked for again`, async ({page}, info) => {
      await serve(page);
      const gate = await broken(page, file);
      await page.goto(LINK);
      await ready(page);
      await shown(page);
      expect((await st(page)).kind).toBe("none");
      await expect(page.locator(".atlas-rec h1")).toHaveText("Midway Mall");
      await expect(page.locator(".atlas-rec-clock")).toHaveText("6:28:01 am");
      await expect(page.locator(".atlas-mapless h2")).toHaveText("Map unavailable");
      await expect(page.locator(".atlas-mapless")).toContainText("You can still check this departure.");
      await expect(page.locator(".atlas-mapless .atlas-rec-facts")).toContainText("6:28:00 am");
      for (const sel of [".atlas-canvas", ".atlas-tools", ".atlas-rec-strip", '[data-key="rec-day"]', ".atlas-note"]) await expect(page.locator(sel)).toBeHidden();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      sameLink(page);
      await scan(page);
      // The evidence opens, and Escape gives the focus back.
      const evidence = page.locator('[data-key="rec-evidence"]');
      await press(page, evidence, info);
      await expect(page.locator("dialog.atlas-evidence")).toContainText("6:28:01 AM");
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog.atlas-evidence")).toBeHidden();
      if (!info.project.name.startsWith("phone")) await expect(evidence).toBeFocused();
      // The map fails again: said, and the record stands.
      const again = page.locator('[data-key="map-retry"]');
      await press(page, again, info);
      await expect(page.locator(".atlas-mapless")).toContainText("The map still couldn't load.");
      await shown(page);
      sameLink(page);
      const reads = [];
      page.on("request", r => { if (/\/data\/views\//.test(r.url())) reads.push(r.url()); });
      gate.open = true;
      await press(page, again, info);
      await expect.poll(async () => (await st(page)).kind, {timeout: 20_000}).toBe("flat");
      await expect(page.locator(".atlas-mapless")).toBeHidden();
      await expect(page.locator(".atlas-canvas")).toBeVisible();
      await expect(page.locator('[data-key="rec-day"]')).toBeVisible();
      await expect(page.locator(".atlas-rec-strip")).toBeVisible();
      // The bus and the stop are placed by the map that came: near the middle of the frame, not in its corner.
      const at = await page.evaluate(() => { const a = document.querySelector(".atlas-root").atlas, [x, y] = a.screen(...a.bus().p), c = document.querySelector(".atlas-canvas"); return [x / c.clientWidth, y / c.clientHeight]; });
      for (const v of at) { expect(v).toBeGreaterThan(.05); expect(v).toBeLessThan(.95); }
      expect(await page.evaluate(() => document.querySelector(".atlas-root").contains(document.activeElement))).toBe(true);
      expect(reads).toEqual([]);
      expect((await st(page)).second).toBe(OWN);
      sameLink(page);
    });
  }

  test("both fail: the request first, then the record, then its map", async ({page}, info) => {
    await serve(page);
    const map = await broken(page, /\/atlas-relief-1\/relief\.json/), code = await broken(page, /\/atlas\/record-io\.js/);
    await page.goto(LINK);
    await ready(page);
    await expect(page.locator(".atlas-lost h2")).toHaveText("The record couldn't load");
    code.open = true;
    await press(page, page.locator('[data-key="record-retry"]'), info);
    await shown(page);
    await expect(page.locator(".atlas-mapless h2")).toHaveText("Map unavailable");
    map.open = true;
    await press(page, page.locator('[data-key="map-retry"]'), info);
    await expect.poll(async () => (await st(page)).kind, {timeout: 20_000}).toBe("flat");
    sameLink(page);
  });

  for (const file of ["atlas", "host"]) {
    test(`${file}.js fails: the page offers the same record again`, async ({page}, info) => {
      await serve(page);
      const gate = await broken(page, new RegExp(`/atlas/${file}\\.js`));
      await page.goto(LINK);
      const again = page.locator("#atlas-help .try-again");
      await expect(again).toBeVisible({timeout: 20_000});
      gate.open = true;
      await press(page, again, info);
      await ready(page);
      await shown(page);
      sameLink(page);
    });
  }

  // A link with only some of a record's keys, or in other letters, is no
  // record, but the reader's link: the retry asks for it as it was written,
  // and the view then says what is wrong with it.
  for (const file of ["atlas", "host"]) for (const query of ["REC=2026-11-25~T2~3&t=23281", "stop=S3"]) {
    test(`${file}.js fails for ?${query.split("=")[0]}=: Try again asks for the same address`, async ({page}, info) => {
      await serve(page);
      const gate = await broken(page, new RegExp(`/atlas/${file}\\.js`));
      await page.goto(`replay.html?${query}`);
      const again = page.locator("#atlas-help .try-again"), asked = page.url();
      await expect(again).toBeVisible({timeout: 20_000});
      await expect(page).not.toHaveURL(asked);
      gate.open = true;
      const [request] = await Promise.all([page.waitForRequest(r => r.isNavigationRequest() && r.frame() === page.mainFrame()), press(page, again, info)]);
      expect(request.url()).toBe(asked);
      await ready(page);
      expect((await st(page)).record?.shown ?? null).toBe(null);
    });
  }

  test("the flat map fails beside a 3D model: Try again in the note", async ({page}, info) => {
    test.skip(info.project.name !== "desktop-light", "one window type is enough");
    await serve(page);
    const gate = await broken(page, /\/atlas-relief-1\/relief\.json/);
    await page.goto(`${LINK}&view=3d`);
    await ready(page);
    await shown(page);
    expect((await st(page)).kind).toBe("3d");
    await page.locator('[data-kind="flat"]').click();
    const again = page.locator('.atlas-note [data-key="flat-retry"]');
    await expect(again).toBeVisible({timeout: 20_000});
    gate.open = true;
    await again.click();
    await expect.poll(async () => (await st(page)).kind, {timeout: 20_000}).toBe("flat");
  });
});

test.describe("what the view says about itself (DUE-135)", () => {
  test("the legend, the About box, the download size and the section links agree with the code", async ({page}, info) => {
    test.skip(info.project.name !== "desktop-light", "words do not depend on the window");
    const read = f => fs.readFileSync(path.join(SITE, f));
    const code = read("atlas/atlas.js").toString();
    // The rules of the clock, as the words have them.
    expect([INTERPOLATE_S, HOLD_S]).toEqual([120, 300]);
    expect(code).toContain("Dashed ring: held at the last GPS report");
    // What the 3D model asks for, as GitHub Pages sends it: text compressed, pictures as they are.
    const text = ["vendor/three-0.187.0/three.js", "vendor/atlas-geo-1/scene.json", "atlas/scene.js"], pictures = ["vendor/atlas-geo-1/earth.jpg", "vendor/atlas-geo-1/earth.png"];
    const sent = text.reduce((n, f) => n + gzipSync(read(f)).length, 0) + pictures.reduce((n, f) => n + read(f).length, 0), size = `about ${(sent / 1e6).toFixed(1)} MB`;
    expect(code).toContain(`const MODEL_SIZE = "${size}";`);
    const said = read("replay.qmd").toString().match(/about [\d.]+ MB/g);
    expect(said.length).toBeGreaterThan(1);
    expect([...new Set(said)]).toEqual([size]);
    // The section links are the site's own.
    await page.goto("replay.html?story=2026-12-14-1155179&view=flat");
    await ready(page);
    const nav = await page.evaluate(() => [".navbar .nav-link", ".atlas-nav a"].map(sel => [...document.querySelectorAll(sel)].map(a => new URL(a.href).pathname.split("/").at(-1)).filter(f => f.endsWith(".html"))));
    for (const file of nav[1].filter(f => f !== "index.html")) expect(nav[0]).toContain(file);
    await page.locator('[aria-label="About this map"]').click();
    const about = page.locator(".atlas-where");
    await expect(about).toContainText("reports up to 2 minutes apart");
    await expect(about).toContainText("more than 5 minutes old");
    await expect(about.locator(".atlas-where-line")).toHaveCount(2);
    for (const line of await about.locator(".atlas-where-line").all()) await expect(line).toBeVisible();
    await scan(page);
  });
});
