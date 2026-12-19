// The reader tests run unchanged on Windows (handoff section 21, finding 6).
//
// import() takes a module specifier, which is a URL. A path made by
// fileURLToPath is a URL on Linux and macOS ("/home/..."), but on Windows it
// is "C:\\...", which Node refuses (ERR_UNSUPPORTED_ESM_URL_SCHEME). One test
// did that: it passed 65 of 66 on Windows. This file holds the rule for every
// test here that imports a module by a computed name: the name is a file URL,
// made with new URL(..., import.meta.url).href.
//
//   node --test tests/reader/*.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import {test} from "node:test";

const here = new URL("./", import.meta.url);
// This file names the pattern in its own words, so it is not scanned.
const files = fs.readdirSync(here).filter(f => f.endsWith(".mjs") && f !== "portable.test.mjs");

test("a computed import() specifier in the reader tests is a file URL (.href), never a path", () => {
  let seen = 0;
  for (const f of files) {
    const text = fs.readFileSync(new URL(f, here), "utf8");
    // import(name), import(`${...}`) and import(${JSON.stringify(name)}) inside code given to a child process.
    for (const m of text.matchAll(/import\(\s*(?:\$\{JSON\.stringify\((\w+)\)\}|(\w+)\s*\))/g)) {
      const name = m[1] ?? m[2];
      seen += 1;
      const made = new RegExp(`\\b(?:const|let)\\s+${name}\\s*=\\s*(.+);`).exec(text)?.[1] ?? "";
      assert.match(made, /^new URL\(.+\)\.href$/, `${f}: import(${name}) where ${name} = ${made || "(not found)"}`);
    }
    assert.doesNotMatch(text, /import\(\s*fileURLToPath\(/, `${f}: import() of a path`);
  }
  // The time zone test in labels.test.mjs is one such import: the scan saw it.
  assert.ok(seen >= 1);
});

test("the specifier made that way is a file URL on Windows too", () => {
  const onWindows = new URL("file:///C:/Users/r/repo/tests/reader/labels.test.mjs");
  const spec = new URL("../../site/pacific.js", onWindows).href;
  assert.equal(spec, "file:///C:/Users/r/repo/site/pacific.js");
  assert.equal(new URL(spec).protocol, "file:");
});
