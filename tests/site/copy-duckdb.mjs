// Copy the query engine's worker and WebAssembly file from the pinned
// @duckdb/duckdb-wasm into a built site, next to the browser module that
// make-duckdb.mjs keeps in site/vendor/. They are about 36 MB, so they are
// copied at build time and never kept in git; scripts/check_site.py (BUILT)
// checks their SHA-256 in the built site.
//
//   node tests/site/copy-duckdb.mjs site/_site
import fs from "node:fs";
import {fileURLToPath} from "node:url";

const site = process.argv[2];
if (!site) throw new Error("usage: node tests/site/copy-duckdb.mjs <built site folder>");
const here = fileURLToPath(new URL(".", import.meta.url));
const pkg = `${here}node_modules/@duckdb/duckdb-wasm`;
const {version} = JSON.parse(fs.readFileSync(`${pkg}/package.json`, "utf8"));
const out = `${site}/vendor/duckdb-wasm-${version}`;
fs.mkdirSync(out, {recursive: true});
for (const name of ["duckdb-browser-eh.worker.js", "duckdb-eh.wasm"]) {
  fs.copyFileSync(`${pkg}/dist/${name}`, `${out}/${name}`);
  console.log(`${out}/${name}: ${fs.statSync(`${out}/${name}`).size} bytes`);
}
