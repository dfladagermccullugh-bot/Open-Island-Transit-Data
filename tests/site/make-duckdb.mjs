// Build the query engine's browser module, site/vendor/duckdb-wasm-<v>/duckdb.js,
// from the pinned @duckdb/duckdb-wasm in package.json and its Apache Arrow:
// only what build/duckdb-entry.js lists. The Explore page imports it on the
// first Run, never at page load. Run it after changing that list or a
// version, then update its SHA-256 in scripts/check_site.py (VENDORED).
//
// The engine's worker and WebAssembly file are too large to keep in git
// (about 36 MB); tests/site/copy-duckdb.mjs copies them into the built site.
//
//   node tests/site/make-duckdb.mjs
import {build} from "esbuild";
import fs from "node:fs";
import {fileURLToPath} from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const {version} = JSON.parse(
  fs.readFileSync(`${here}node_modules/@duckdb/duckdb-wasm/package.json`, "utf8"),
);
const out = `${here}../../site/vendor/duckdb-wasm-${version}`;
const result = await build({
  entryPoints: [`${here}build/duckdb-entry.js`],
  outfile: `${out}/duckdb.js`,
  metafile: true,
  bundle: true,
  format: "esm",
  platform: "browser",
  minify: true,
  legalComments: "none",
  banner: {js: `// DuckDB-WASM ${version} (MIT) and Apache Arrow (Apache-2.0), built by tests/site/make-duckdb.mjs.`},
});

// Every package with code in the bundle keeps its license notice beside it.
const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const m = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\//);
  if (m) packages.add(m[1]);
}
const notices = [...packages].sort().map(name => {
  const dir = `${here}node_modules/${name}`;
  const pkg = JSON.parse(fs.readFileSync(`${dir}/package.json`, "utf8"));
  const file = fs.readdirSync(dir).find(f => /^licen[cs]e/i.test(f));
  const text = file ? fs.readFileSync(`${dir}/${file}`, "utf8").trim() : `License: ${pkg.license}`;
  return `${name} ${pkg.version}\n\n${text}\n`;
});
fs.writeFileSync(`${out}/LICENSE`, notices.join("\n" + "-".repeat(72) + "\n\n"));
console.log(`duckdb.js: ${packages.size} packages: ${[...packages].sort().join(", ")}`);
