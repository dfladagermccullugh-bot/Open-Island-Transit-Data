// Build what the Service Atlas loads when a reader turns the 3D view on:
//
//   site/vendor/three-<version>/three.js   three.js, only what
//                                          build/three-entry.js lists
//   site/vendor/<font>-<version>/          the Latin files of two of the
//                                          Atlas's typefaces (DM Sans, the
//                                          third, is one variable file made
//                                          by scripts/make_atlas_font.py)
//
// from the pinned packages in package.json. Nothing here loads with a page:
// site/atlas/atlas.js asks for these files after the 3D switch is used. Run
// it after changing the list or a version, then update the SHA-256 of each
// file in scripts/check_site.py (VENDORED).
//
//   node tests/site/make-three.mjs
import {build} from "esbuild";
import fs from "node:fs";
import {fileURLToPath} from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const vendor = `${here}../../site/vendor`;
const pkg = name => JSON.parse(fs.readFileSync(`${here}node_modules/${name}/package.json`, "utf8"));

const three = pkg("three").version;
const out = `${vendor}/three-${three}`;
await build({
  entryPoints: [`${here}build/three-entry.js`],
  outfile: `${out}/three.js`,
  bundle: true,
  format: "esm",
  platform: "browser",
  minify: true,
  target: "es2022",
  legalComments: "none",
  banner: {js: `// three.js ${three} (MIT), trimmed by tests/site/make-three.mjs.`},
});
fs.copyFileSync(`${here}node_modules/three/LICENSE`, `${out}/LICENSE`);
console.log(`three.js ${three}: ${fs.statSync(`${out}/three.js`).size.toLocaleString("en-US")} bytes`);

// [package, folder, [weight, style] ...]: the files the reference uses.
const FONTS = [
  ["@fontsource/ibm-plex-mono", "ibm-plex-mono", [[500, "normal"]]],
  ["@fontsource/instrument-serif", "instrument-serif", [[400, "italic"]]],
];
for (const [name, folder, faces] of FONTS) {
  const dir = `${vendor}/${folder}-${pkg(name).version}`;
  fs.mkdirSync(dir, {recursive: true});
  for (const [weight, style] of faces) {
    const file = `${folder}-latin-${weight}-${style}.woff2`;
    fs.copyFileSync(`${here}node_modules/${name}/files/${file}`, `${dir}/${file}`);
  }
  fs.copyFileSync(`${here}node_modules/${name}/LICENSE`, `${dir}/LICENSE`);
  console.log(`${folder} ${pkg(name).version}: ${faces.length} files`);
}
