// Every page loads, runs all its cells, logs no error and shows its figures,
// whatever data stands behind it.
import {PAGES, expect, expectClean, open, test} from "./fixtures.mjs";
import {SCENARIOS, useScenario} from "./scenarios.mjs";

const DATA_PAGES = ["index", "routes", "ontime", "docs", "quality", "data", "limits", "compare", "stops", "replay", "predictions", "explore"];

for (const name of PAGES) {
  test(`${name} runs clean`, async ({page, problems}) => {
    await open(page, name);
    await expectClean(page, problems);
    await expect(page.locator("main h1")).toHaveCount(1);
  });
}

for (const scenario of Object.keys(SCENARIOS).filter(s => s !== "real")) {
  for (const name of DATA_PAGES) {
    test(`${name} runs clean with ${scenario} data`, async ({page, problems}) => {
      await useScenario(page, scenario);
      await open(page, name);
      // A missing file is a 404 the page is built to expect, not a problem;
      // so is the 503 of the server-error scenario (DUE-60), which the page must survive.
      const real = problems.filter(p => !/Failed to load resource.*(404|503)/.test(p));
      await expectClean(page, real);
      expect(await page.locator("main").innerText()).not.toMatch(/NaN|undefined|Invalid Date|\[object Object\]/);
    });
  }
}

test("a route opened by its address runs clean", async ({page, problems}) => {
  await open(page, "routes", {hash: "#60"});
  await expectClean(page, problems);
  await expect(page.locator("main h2").first()).toContainText("Route 60");
});

test("a missing page shows the 404 page with working styles and links", async ({page, problems}) => {
  const response = await page.goto("no/such/page.html");
  expect(response.status()).toBe(404);
  await expect(page.locator("main")).toContainText(/find|exist|missing/i);
  // Styles and links must not depend on how deep the missing address was.
  await expect(page.locator(".navbar")).toHaveCSS("display", "flex");
  const home = await page.locator(".navbar a.navbar-brand").getAttribute("href");
  expect(new URL(home, page.url()).pathname).toMatch(/^\/(index\.html)?$/);
  // The footer's date is read from the site's own folder, not from beside
  // the missing address: the only 404 is the page that was asked for.
  await expect(page.locator("#data-through")).toContainText("Data through");
  // The publishing gate's report, from build.json, links to its explanation
  // (a data branch from before the first promotion has none).
  const build = await (await page.request.get(new URL("/data/build.json", page.url()).href)).json();
  const gate = page.locator("#data-through a");
  if (build.gate) {
    await expect(gate).toHaveText(/^Passed \d+ data consistency checks on [A-Z][a-z]+ \d{1,2}, \d{4}$/);
    expect(new URL(await gate.getAttribute("href")).pathname).toBe("/limits.html");
  } else {
    await expect(gate).toHaveCount(0);
  }
  expect(problems.filter(p => /404/.test(p))).toHaveLength(1);
  expect(problems.filter(p => !/404/.test(p))).toEqual([]);
});
