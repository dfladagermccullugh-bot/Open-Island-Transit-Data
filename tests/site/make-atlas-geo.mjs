// Write the Service Atlas's terrain and scenery, site/vendor/atlas-geo-1/,
// from the reference build of the Service Atlas (the handoff's
// Atlas/reference/src folder):
//
//   earth.jpg   the shaded surface, north up (copied as it is)
//   earth.png   the height field, 14 gray steps for each scene unit (copied)
//   scene.json  roads, illustrative trees and buildings, and the numbers that
//               tie scene coordinates to the two images and to longitude and
//               latitude
//
// The reference's world.json also holds one day of sample bus data; none of
// it is copied. The site draws buses, routes and stops from its own
// published files. These three files are static: they are kept in git and
// pinned in scripts/check_site.py (VENDORED), so a build of the site needs
// neither the handoff nor this script. Run it only to make them again:
//
//   node tests/site/make-atlas-geo.mjs <path to Atlas/reference/src>
import fs from "node:fs";
import {fileURLToPath} from "node:url";

const src = process.argv[2];
if (!src) {
  console.error("usage: node tests/site/make-atlas-geo.mjs <path to Atlas/reference/src>");
  process.exit(2);
}
const here = fileURLToPath(new URL(".", import.meta.url));
const out = `${here}../../site/vendor/atlas-geo-1`;
fs.mkdirSync(out, {recursive: true});
const world = JSON.parse(fs.readFileSync(`${src}/world.json`, "utf8"));
const scene = {
  // Scene coordinates are a local Web Mercator plane (recipes/atlas.py of the
  // handoff): x east, z south, centered on `center` in a box `size` wide.
  projection: {center: [-122.525, 48.206], zoom_units: 805, size: [840, 760]},
  // Where scene coordinates fall in the two images: pixel = (x - x0) * scale.
  x0: world.x0, y0: world.y0, scale: world.scale,
  height_steps_per_unit: 14,
  roads: world.roads,
  trees: world.trees,
  blocks: world.blocks,
};
fs.writeFileSync(`${out}/scene.json`, JSON.stringify(scene) + "\n");
for (const name of ["earth.jpg", "earth.png"]) fs.copyFileSync(`${src}/${name}`, `${out}/${name}`);
for (const name of ["scene.json", "earth.jpg", "earth.png"]) {
  console.log(`${name}: ${fs.statSync(`${out}/${name}`).size.toLocaleString("en-US")} bytes`);
}
